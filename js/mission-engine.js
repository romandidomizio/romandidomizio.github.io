import { missions } from './lab-catalog.js';
import { stepTimeout, validatePlan, variant } from './scenarios.js';
import { freeze } from './verification-format.js';
import { loadJSON } from './lab-ui.js';

const failure = () => new Error('The input is unavailable or no longer matches this scenario. Check the source and retry.');
const expect = ok => { if (!ok) throw failure(); };
const ref = value => value.replace('/', '.');

export async function execute(value, index, packet, read, signal) {
    const current = validatePlan(value);
    const { controls, preset, seed, steps } = current;
    const mission = missions[preset];
    expect(Number.isInteger(index) && index >= 0 && index < steps.length &&
        (index === 0 ? packet == null : packet?.schema === mission.handoff));
    const step = steps[index];
    let output, explanation, state, sources;
    const check = () => { if (signal.aborted) throw failure(); };
    check();
    if (step === 'verification') {
        const { createAssessment } = await import('./verification-engine.js');
        check();
        output = createAssessment(controls, 'brief');
        const c = output.counts;
        state = c.unresolved ? 'review' : 'complete';
        explanation = `${c.pass} of ${c.total} checks passed. ${c.unresolved} unresolved. ${output.findings[0].reason}`;
        sources = output.records.map(r => r.id);
    } else if (step === 'report') {
        const { createReport } = await import('./report-engine.js');
        check();
        expect(packet.scenario === 'brief' && packet.controls.evidence === controls.evidence && packet.revision === 1);
        output = createReport(packet);
        state = output.status === 'blocked' ? 'blocked' : 'review';
        explanation = (state === 'blocked' ? 'Signoff blocked. ' : 'Draft ready for human review. ') +
            output.sections[0].claim.text + ' ' + output.sections[1].claim.text;
        sources = output.summary.claim.refs;
    } else if (preset === 'rover') {
        const [data, { reviewSession }, { incident, summarize }] = await Promise.all([
            read('/data/curiosity.json', signal), import('./rover-review.js'), import('./rover-packet.js')
        ]);
        check();
        expect(data?.revision === 'a71ac9d291b7a138276a6e908ca555c3bbad5f00' && data.windows?.length === 243);
        sources = ['p10.' + controls.start, 'forest.200', 'logistic'];
        if (!index) {
            const session = reviewSession(data, '');
            output = incident(data, session.select(controls));
            state = output.route === 'review' ? 'review' : 'complete';
            explanation = `${output.forestVotes} forest votes at a cutoff of ${controls.votes}. The logistic reviewer chose ${output.reviewer}. ` +
                (output.route === 'review' ? 'A person must decide.' : 'Both models ' + output.route + ' the window.');
        } else {
            expect(packet.start === controls.start && packet.cutoff === controls.votes && packet.action === null);
            output = summarize(packet, data);
            state = packet.route === 'review' ? 'review' : 'complete';
            explanation = output.status + '. ' + output.summary.at(-1).split('. ')[0] + '.';
        }
    } else if (preset === 'capacity') {
        const [library, { runMemory }, { applyCapacity }] = await Promise.all([
            read('/data/memory/library.json', signal), import('./memory-engine.js'), import('./memory-capacity.js')
        ]);
        check();
        if (!index) {
            output = runMemory(library, { seed, memory: controls.memory, handoffs: false });
            state = output.constraint ? 'complete' : 'blocked';
            explanation = output.constraint ? `The current allocation permits ${output.constraint.maxReplicas} local workers. You requested ${controls.replicas}.` :
                'No verified allocation. ' + output.recommendation.summary;
            sources = output.recommendation.citations;
        } else {
            expect(packet.config.seed === seed && packet.config.memory === controls.memory && packet.config.handoffs === false &&
                packet.config.scenario === 'updated' && packet.config.verification && packet.config.retrieval === 'vector');
            output = applyCapacity(library, packet, controls.replicas);
            state = output.status === 'blocked' ? 'blocked' : 'complete';
            explanation = output.reason;
            sources = packet.recommendation.citations;
        }
    } else throw failure();
    expect(output.schema === (index ? mission.output : mission.handoff));
    return freeze({ step, output, explanation, state, sources });
}

// Every step receives its predecessor's actual output. No names, code, data
// paths or output objects are taken from a URL or from an imported scenario.
export function createMission(value, { read = loadJSON, onChange = () => {}, retry = 0 } = {}) {
    const plan = validatePlan(value);
    const choices = plan.compare ? [plan, variant(plan)] : [plan];
    const id = crypto.randomUUID();
    const events = [];
    const data = new Map();
    let status = 'ready', held = false, active, accepted = false;
    const snapshot = () => freeze({ id, plan, choices, events: [...events], status, retry, accepted });
    const publish = () => onChange(snapshot());
    const load = (path, signal) => {
        if (!data.has(path)) data.set(path, read(path, signal));
        return data.get(path);
    };
    function cancel() {
        if (['complete', 'canceled', 'failed'].includes(status)) return;
        status = 'canceled';
        active?.abort();
        data.clear();
        publish();
    }
    function pause() {
        if (status === 'running') {
            held = true;
            status = 'pausing';
            publish();
        }
    }
    async function advance({ all = false, accept = false } = {}) {
        if (!['ready', 'paused', 'gate'].includes(status)) return;
        if (status === 'gate') {
            if (!accept) return;
            accepted = true;
        }
        held = !all;
        do {
            const index = events.length;
            const controller = active = new AbortController();
            const start = performance.now();
            const deadline = setTimeout(() => controller.abort(), stepTimeout);
            status = 'running';
            publish();
            try {
                const { signal } = controller;
                const stop = new Promise((_, reject) => {
                    if (signal.aborted) reject(failure());
                    else signal.addEventListener('abort', () => reject(failure()), { once: true });
                });
                const rows = await Promise.race([stop, Promise.all(choices.map((input, column) =>
                    execute(input, index, events[index - 1]?.rows[column].output, load, signal)))]);
                const ms = performance.now() - start;
                expect(!signal.aborted && ms < stepTimeout);
                events.push(freeze({ index, rows, ms }));
                if (events.length === plan.steps.length) status = 'complete';
                else status = plan.review ? 'gate' : 'paused';
            } catch {
                controller.abort();
                if (status !== 'canceled') status = 'failed';
            } finally {
                clearTimeout(deadline);
                active = null;
            }
            if (status !== 'canceled') publish();
        } while (!held && status === 'paused');
        if (['complete', 'failed'].includes(status)) data.clear();
    }
    return { snapshot, advance, pause, cancel };
}

const stages = {
    verification: ['Check evidence', 'Evaluate the two supplied policy records independently.', 'Missing evidence stays open.'],
    report: ['Draft report', 'Cite both records and verify each claim against the assessment.', 'A missing source blocks signoff.'],
    curiosity: ['Review signal', 'Evaluate the forest and logistic reviewer at the selected window.', 'A model disagreement needs a person.'],
    incident: ['Summarize alert', 'Recompute the packet before describing the route and label.', 'A mismatched packet produces no summary.'],
    memory: ['Retrieve limit', 'Find the current allocation, deadline and budget with vector search.', 'An unsupported claim blocks the plan.'],
    inference: ['Compare recovery', 'Apply the verified limit and simulate both routes with the same arrivals.', 'No verified limit means no simulated deployment.']
};

export function missionTrace(snapshot) {
    const { id, plan, events, retry, status, accepted } = snapshot;
    const m = missions[plan.preset];
    const run = { id, lab: 'operations', origin: m.origin, mode: m.execution };
    const steps = events.map(({ index, rows, ms }) => {
        const key = plan.steps[index];
        const [name, description, failure] = stages[key];
        const state = rows.some(r => r.state === 'blocked') ? 'blocked' :
            rows.some(r => r.state === 'review') ? 'review' : 'complete';
        return { id: key, parent: index ? plan.steps[0] : null, name, description, failure,
            assumption: m.limits, sources: [...new Set(rows.flatMap(row => row.sources))], ms, retry,
            input: ref(index ? m.handoff : m.input), output: ref(index ? m.output : m.handoff),
            outputText: rows.map(r => r.explanation).join(' / '), status: state,
            reason: state === 'complete' ? 'validated-output' : state === 'review' ? 'review-required' : 'blocked-by-evidence',
            action: index && accepted ? 'Continued at checkpoint' : null, cost: 0 };
    });
    if (['failed', 'canceled'].includes(status)) {
        const key = plan.steps[events.length];
        const [name, description, failure] = stages[key];
        steps.push({ id: key, parent: events.length ? plan.steps[0] : null, name, description, failure,
            assumption: m.limits, input: ref(events.length ? m.handoff : m.input), output: 'none',
            reason: status === 'failed' ? 'step-unavailable' : 'operator-canceled', retry,
            status: status === 'failed' ? 'failed' : 'cancelled', cost: 0 });
    }
    return [run, steps];
}
