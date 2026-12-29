import { byId, download, el, fmt, table, dollars } from './lab-ui.js';
import { labs, missions } from './lab-catalog.js';
import { changes, planInfo, resultInfo } from './scenarios.js';

export const names = {
    verification: 'Check evidence', report: 'Draft report',
    curiosity: 'Review signal', incident: 'Summarize alert',
    memory: 'Retrieve limit', inference: 'Simulate recovery'
};
const label = key => ({
    valid: 'verified', missing: 'missing', stale: 'stale', shared: 'shared', private: 'private'
})[key] ?? key;
export function settings(p) {
    const c = p.controls;
    return {
        audit: 'Location record · ' + label(c.evidence),
        rover: 'Start ' + (c.start ? fmt(c.start) : '') + ' · Cutoff of ' + c.votes + (c.votes === 1 ? ' vote' : ' votes'),
        capacity: c.replicas + (c.replicas === 1 ? ' worker · ' : ' workers · ') + c.memory + ' memory'
    }[p.preset];
}

export function showSetup(current, previous) {
    const { plan, choices } = current;
    const info = planInfo(plan);
    byId('source').textContent = info.origin;
    byId('question').textContent = info.question ?? info.title;
    byId('explain').textContent = plan.steps.length === 1 ? {
        audit: 'Check the location and password records. Inspect which facts support each result.',
        rover: 'Use the original P-10 models to check the route at the selected cutoff.',
        capacity: 'The original brief proposed six workers. Check your requested count against the current limit.'
    }[plan.preset] : {
        audit: 'Two records support different claims. Check the records before drafting a report.',
        rover: 'Use the original P-10 models. Check the route before writing an incident summary.',
        capacity: 'The original brief proposed six workers. Test your requested count against the current limit, then compare recovery plans.'
    }[plan.preset];
    const delta = previous ? changes(previous, plan) : [];
    byId('preview').replaceChildren(...choices.map((c, i) =>
        el('p', {}, el('strong', {}, i ? 'Compare · ' : 'Run · '), settings(c))),
        ...(delta.length ? [el('p', { class: 'lab-muted' }, 'Changed · ' + delta.join(', '))] : []));
    byId('limits').textContent = info.execution + ' · No data submitted · $0 API cost. ' +
        plan.steps.length + (plan.steps.length === 2 ? ' steps' : ' step') + ' · 10 s limit per step. ' +
        (plan.preset === 'capacity' ? 'Seed ' + plan.seed + '. ' : '') + info.limits;
    byId('steps').replaceChildren(...plan.steps.map(step => el('li', {}, names[step])));
}

function evidence(row) {
    const value = row.output;
    if (row.step === 'verification') return value.findings.map(f => el('p', { class: 'lab-muted' },
        el('strong', {}, f.title + ' · '), f.status.replaceAll('-', ' '), ' · ', f.id));
    if (row.step === 'report') return [el('p', { class: 'lab-muted' }, value.summary.claim.text),
        el('p', { class: 'lab-muted' }, 'Cited records · ' + value.summary.claim.refs.join(', '))];
    if (row.step === 'curiosity') return [
        el('p', { class: 'lab-muted' }, `Windows use 50 samples. Selected ${fmt(value.start)}–${fmt(value.end)}. No human decision yet.`)];
    if (row.step === 'incident') return [
        ...value.summary.slice(0, -1).map(s => el('p', {}, s)), el('p', { class: 'lab-muted' }, value.limitation)];
    if (row.step === 'memory') return [
        el('p', { class: 'lab-muted' }, 'Sources · ' + (value.recommendation.citations.join(', ') || 'none')),
        el('p', { class: 'lab-muted' }, `${value.metrics.retained} of ${value.metrics.total} constraints retained.`)];
    if (!value.plans.length) return [el('p', {}, 'Simulation withheld. Give the coordinator access to the current allocation.')];
    return [table('Recovery under identical arrivals', ['Metric', 'Local', 'Hybrid'], [
        ['Completed', ...value.plans.map(p => p.stats.completed + '/' + p.stats.arrivals)],
        ['Completed p95 (ms)', ...value.plans.map(p => p.stats.p95Ms == null ? '–' : fmt(p.stats.p95Ms))],
        ['USD', ...value.plans.map(p => dollars(p.costs.totalUsd))],
        ['Target', ...value.plans.map(p => p.status)]
    ]),
        el('p', { class: 'lab-muted' }, `Finish every request within a simulated $${value.constraint.budgetUsd.toFixed(2)} budget. The p95 of completed requests must be at most ${fmt(value.constraint.targetMs)} ms.`)];
}

function packetView(packet) {
    if (packet.schema === 'memory/1') return {
        schema: packet.schema, origin: packet.origin, mode: packet.mode,
        config: packet.config, constraint: packet.constraint, recommendation: packet.recommendation
    };
    if (packet.schema === 'archive-assessment/1') return {
        schema: packet.schema, evidenceRevision: packet.evidenceRevision, provenance: packet.provenance,
        findings: packet.findings, records: packet.records.map(({ id, version, state, normalized }) => ({ id, version, state, normalized }))
    };
    return packet;
}

function file(row, plan) {
    const button = el('button', { type: 'button' }, plan.steps.length === 1 ? 'Save output (JSON)' : 'Save handoff (JSON)');
    button.setAttribute('aria-label', button.textContent + ' · ' + settings(plan));
    button.addEventListener('click', () => download('handoff-' + row.step + '.json', row.output));
    return button;
}

function card(row, i, current) {
    const value = row.output;
    const action = el('div', { class: 'lab-actions' });
    const p = current.choices[i];
    if (p.preset === 'audit') {
        const assessment = value.assessment || value;
        const inspect = el('button', { type: 'button' }, 'Review this draft');
        const note = el('p', { role: 'status' });
        inspect.addEventListener('click', async () => {
            try {
                const { openReport } = await import('./assessment-relay.js');
                if (inspect.isConnected) openReport(assessment);
            } catch {
                note.textContent = 'Tab storage unavailable. Save the handoff below, then open the file in the reporting lab.';
            }
        });
        if (row.step === 'report') {
            action.append(inspect, el('p', { class: 'lab-muted' }, 'This passes the fictional assessment to the report lab in this tab. The transfer is read once within five minutes.'));
        }
        action.append(el('a', { href: labs.verification.route + '?evidence=' + p.controls.evidence }, 'Full assessment'), note);
    } else if (p.preset === 'rover') {
        action.append(el('a', { href: '/telemetry.html?' + new URLSearchParams(p.controls) }, 'Inspect this signal'));
    } else {
        for (const id of ['memory', 'inference']) if (labs[id]) {
            const params = id === 'memory' ? { memory: p.controls.memory, handoffs: 'off', seed: p.seed } :
                { replicas: value.applied ?? p.controls.replicas, seed: p.seed };
            if (id === 'inference' && !value.plans?.length) continue;
            action.append(el('a', { href: labs[id].route + '?' + new URLSearchParams(params) }, id === 'memory' ? 'Inspect memory' : 'Inspect queue'));
        }
    }
    for (const control of action.querySelectorAll('button, a')) {
        control.setAttribute('aria-label', control.textContent + ' · ' + settings(p));
    }
    return el('article', { class: 'mission-card' },
        el('p', { class: 'lab-label' }, i ? 'Comparison' : 'Your run'),
        el('h3', {}, settings(p)),
        el('p', { class: row.state === 'complete' ? 'lab-lead' : 'lab-warn' }, row.explanation),
        ...evidence(row), action);
}

export function showOutcome(current) {
    const { plan, events, choices, status } = current;
    const m = missions[plan.preset];
    const event = events.at(-1);
    byId('output').hidden = !event;
    if (!event) {
        byId('comparison').replaceChildren();
        byId('handoff').replaceChildren();
        return;
    }
    const heading = event.index ? {
        audit: 'Two claims and their totals', rover: 'Incident summary', capacity: 'Recovery plans'
    }[plan.preset] : names[plan.steps[0]] + ' · Results';
    // Use a fresh heading so focus identifies the new result even if the
    // handoff completed in one frame.
    byId('outcome-text').textContent = event.rows.map(({ step, output, explanation }, i) => {
        let result = explanation.split('. ')[0];
        if (step === 'curiosity') result = output.route === 'review' ? 'Human review' : 'Models ' + output.route;
        if (step === 'inference') result = output.plans.length ? output.plans.map(p =>
            (p.config.strategy === 'self' ? 'Local ' : 'Hybrid ') + p.stats.completed + ' of ' + p.stats.arrivals + ' completed, target ' + p.status
        ).join(', ') : 'Simulation withheld';
        return settings(choices[i]) + '. ' + result.replace(/\.$/, '') + '.';
    }).join(' ');
    byId('outcome').replaceWith(el('h2', { id: 'outcome', tabindex: -1, 'aria-describedby': 'outcome-text' }, heading));
    const info = resultInfo(current);
    byId('outcome-lead').textContent = (plan.compare ? m.alternative + '. ' : '') +
        (status === 'gate' ? 'Inspect the evidence before continuing.' : info.origin + ' · ' + info.execution);
    byId('comparison').replaceChildren(...event.rows.map((row, i) => card(row, i, current)));
    const previous = byId('handoff').querySelector('details');
    const packets = events[0].rows;
    const title = (plan.steps.length === 1 ? 'Inspect the output · ' : 'Inspect the handoff · ') + m.handoff;
    const details = el('details', { open: previous?.open ?? false },
        el('summary', {}, title),
        el('p', {}, 'The exact step outputs stay local. This view lists decision fields. The JSON button saves the full demo record for that run.'),
        ...packets.map((row, i) =>
            el('div', {}, el('h3', {}, settings(choices[i])),
                el('pre', { tabindex: 0 }, JSON.stringify(packetView(row.output), null, 2)), file(row, choices[i]))));
    byId('handoff').replaceChildren(details);
}
