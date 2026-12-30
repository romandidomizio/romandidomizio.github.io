// Deterministic roles read a bounded set of original fictional records. Ranking
// uses prerecorded representations. No text generation or provider calls.
import { seedGenerator } from './lab-ui.js';
import { numberField, choiceField, toggleField, seedField, settings, runKey, record } from './inference-fields.js';
import { references } from './memory-references.js';

export const memoryDefaults = Object.freeze({
    seed: 42, memory: 'shared', retrieval: 'vector', contextTokens: 160,
    citations: true, handoffs: true, verification: true, scenario: 'updated', k: 3
});

const scenarios = Object.freeze({
    updated: 'The researcher has a revised allocation. The latest note permits three workers.',
    stale: 'The search index predates all three revisions. The old plan is still visible.',
    conflict: 'Two notes at version 2 disagree about the worker limit. The reviewer needs a correction.',
    missing: 'The revised spending cap is absent from the index. The original budget is out of date.',
    irrelevant: 'The query asks about cover art and page counts. The decision needs operating limits.',
    corrected: 'A version 3 correction replaces both allocation notes. The budget and response deadline still apply.'
});

export const memoryFields = Object.freeze({
    seed: seedField,
    memory: choiceField('Research notes', ['shared', 'private'], 'Private allocations travel only through explicit handoffs.'),
    retrieval: choiceField('Retrieval', ['off', 'lexical', 'vector'], 'Compare term overlap and a six-dimensional latent index.'),
    contextTokens: numberField('Context tokens per role', 8, 512, 'Keep whole notes in order until the next one will not fit.'),
    citations: toggleField('Include citations', 'Attach the source ID for each proposed value.'),
    handoffs: toggleField('Pass evidence between roles', 'Forward each retained source to the next role, even from private notes.'),
    verification: toggleField('Verify before approval', 'A proposal without verification cannot drive the simulator.'),
    scenario: choiceField('Source state', Object.keys(scenarios), 'Change what is available or try a correction.'),
    k: numberField('Results per search', 1, 6, 'Rank up to this many records before applying the context limit.')
});

const roles = ['planner', 'researcher', 'reviewer', 'coordinator'];
const models = {
    vector: 'Cosine ranking of prerecorded six-dimensional TF-IDF/SVD embeddings.',
    lexical: 'Lexical cosine ranking of prerecorded TF-IDF word vectors.',
    off: 'Retrieval off. Roles can still read the brief, permitted attachments and explicit handoffs.'
};
const fields = ['maxReplicas', 'budgetUsd', 'targetMs'];
const labels = { maxReplicas: 'worker limit', budgetUsd: 'budget', targetMs: 'response deadline' };
// Fact extraction is an explicit fixture mapping. It is applied only to notes
// inside a role's final context. New records never acquire implicit authority.
const facts = {
    'plan.v1': { maxReplicas: 6, budgetUsd: 0.3, targetMs: 8000 },
    'allocation.v2': { maxReplicas: 3 }, 'alternate.v2': { maxReplicas: 4 },
    'allocation.v3': { maxReplicas: 3 }, 'budget.v2': { budgetUsd: 0.2 },
    'deadline.v2': { targetMs: 5000 }
};

function expect(valid) {
    if (!valid) throw new TypeError('The Harbor source index is missing, stale or malformed. Reload the approved index.');
}

function keysMatch(object, keys) {
    return record(object) && Reflect.ownKeys(object).length === keys.length && keys.every(key => Object.hasOwn(object, key));
}

function verifyEntry(entry, text) {
    expect(entry.text === text);
    for (const key of ['lexical', 'vector']) {
        const coordinates = entry[key];
        expect(Array.isArray(coordinates) && coordinates.length ===
            (key === 'lexical' ? references.model.terms : references.model.dimensions));
        let squared = 0;
        for (const x of coordinates) {
            expect(Number.isFinite(x) && (key === 'vector' || x >= 0));
            squared += x * x;
        }
        expect(Math.abs(squared - 1) < 1e-6);
    }
}

function validateLibrary(library) {
    expect(keysMatch(library, ['schema', 'model', 'records', 'queries']) && library.schema === 'memory-library/1');
    expect(keysMatch(library.model, Object.keys(references.model)));
    for (const [key, value] of Object.entries(references.model)) {
        const actual = library.model[key];
        if (Array.isArray(value)) {
            expect(Array.isArray(actual) && actual.length === value.length && value.every((v, i) => v === actual[i]));
        } else expect(actual === value);
    }
    expect(Array.isArray(library.records) && library.records.length === references.model.documents);
    const ids = new Set();
    for (const row of library.records) {
        expect(keysMatch(row, ['id', 'version', 'owner', 'text', 'lexical', 'vector']));
        expect(typeof row.id === 'string' && Object.hasOwn(references.notes, row.id) && !ids.has(row.id));
        const [version, owner, text] = references.notes[row.id];
        expect(row.version === version && row.owner === owner);
        verifyEntry(row, text);
        ids.add(row.id);
    }
    expect(keysMatch(library.queries, Object.keys(references.queries)));
    for (const [id, text] of Object.entries(references.queries)) {
        const query = library.queries[id];
        expect(keysMatch(query, ['text', 'lexical', 'vector']));
        verifyEntry(query, text);
    }
}

function cosine(a, b) {
    let dot = 0, left = 0, right = 0;
    for (let i = 0; i < a.length; i++) {
        dot += a[i] * b[i];
        left += a[i] ** 2;
        right += b[i] ** 2;
    }
    return Math.max(-1, Math.min(1, dot / Math.sqrt(left * right)));
}

function rank(available, query, config, relevant) {
    if (config.retrieval === 'off') return [];
    const method = config.retrieval;
    const scored = available.map(row => ({
        id: row.id, version: row.version, text: row.text, relevant: relevant.includes(row.id),
        score: cosine(query[method], row[method])
    }));
    scored.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
    return scored.slice(0, config.k).map((row, i) => ({ ...row, rank: i + 1 }));
}

function indexFor(records, scenario) {
    return records.filter(({ id, version }) => {
        if (scenario === 'stale') return version === 1;
        if (id === 'alternate.v2') return scenario === 'conflict';
        if (id === 'allocation.v3') return scenario === 'corrected';
        if (id === 'allocation.v2') return scenario !== 'corrected';
        if (id === 'budget.v2') return scenario !== 'missing';
        return true;
    });
}

// Local accounting units: a word, decimal numeral or punctuation mark. A
// partly visible record is dropped whole so it cannot be cited out of context.
function tokenCount(text) {
    return text.match(/[A-Za-z]+|[0-9]+(?:\.[0-9]+)?|[^\s]/g)?.length ?? 0;
}

function shorten(ids, lookup, limit) {
    const context = [], dropped = [];
    let tokens = 0;
    for (const id of new Set(ids)) {
        const { version, text } = lookup.get(id);
        const count = tokenCount(text);
        if (dropped.length || tokens + count > limit) dropped.push(id);
        else {
            context.push({ id, version, text });
            tokens += count;
        }
    }
    return { context, dropped, tokens };
}

function readFact(key, context) {
    const candidates = context.filter(row => facts[row.id]?.[key] !== undefined);
    const newest = Math.max(...candidates.map(row => row.version));
    const latest = candidates.filter(row => row.version === newest);
    if (!latest.length) return { key, source: null, value: null, conflict: false };
    if (new Set(latest.map(row => facts[row.id][key])).size > 1) {
        return { key, source: null, value: null, conflict: true };
    }
    const source = latest[0].id;
    return { key, source, value: facts[source][key], conflict: false };
}

function roleStep(role, index, lookup, query, incoming, relevant, config) {
    const planner = role === 'planner';
    const available = index.filter(row => planner ? row.id === 'plan.v1' :
        config.memory === 'shared' || row.owner === 'team' || role === 'researcher');
    const searchable = available.map(row => row.id);
    const visible = [...new Set([...searchable, ...incoming])];
    const retrieved = planner ? [] : rank(available, query, config, relevant);
    // The conflict exercise attaches the counterclaim separately. It never
    // inflates top-k recall. Access rules apply to the attachment too.
    const attached = config.scenario === 'conflict' && visible.includes('alternate.v2') ? ['alternate.v2'] : [];
    const candidates = [...retrieved.map(row => row.id), ...attached, ...incoming, 'plan.v1'];
    const { context, dropped, tokens } = shorten(candidates, lookup, config.contextTokens);
    const handoff = config.handoffs && role !== 'coordinator' ? context.map(row => row.id) : [];
    const values = fields.map(key => readFact(key, context));
    const limit = values[0];
    const summary = limit.conflict ? 'The worker limits conflict.' :
        limit.value === null ? 'No worker limit survived in context.' :
        'The visible plan permits ' + limit.value + ' local workers under ' + limit.source + '.';
    const reason = planner ? 'original-brief' : limit.conflict ? 'conflicting-sources' :
        dropped.length ? 'context-truncated' : config.retrieval === 'off' ? 'retrieval-off' :
        incoming.length ? 'records-received' : 'local-search';
    return { role, searchable, visible, retrieved, received: [...incoming], attached, context, dropped, handoff, tokens, reason, summary };
}

function decide(step, config, required) {
    const claims = fields.map(key => {
        const observed = readFact(key, step.context);
        const current = observed.source !== null && required[key].length === 1 &&
            observed.source === required[key][0];
        const source = config.citations ? observed.source : null;
        return { key, value: observed.value, source, supported: current && source !== null, current,
            conflict: observed.conflict || required[key].length > 1 };
    });
    const reasons = [];
    for (const fact of claims) {
        if (fact.conflict) reasons.push('The ' + labels[fact.key] + ' has competing versions. Request a correction.');
        else if (!fact.current) reasons.push('No current support for the ' + labels[fact.key] + '.');
    }
    if (!config.citations) reasons.push('Citations are off. Restore source links to verify the plan.');
    if (!config.verification) reasons.push('Verification is off. This proposal cannot drive a simulation.');
    const status = !config.verification ? 'unverified' : reasons.length ? 'blocked' : 'verified';
    const citations = [...new Set(claims.map(fact => fact.source).filter(Boolean))];
    const [replicas, budgetUsd, targetMs] = claims.map(fact => fact.value);
    const summary = status === 'verified' ?
        'Limit the drill to ' + replicas + ' local workers, $' + budgetUsd.toFixed(2) +
            ' per run and a ' + targetMs + ' ms p95 deadline.' :
        status === 'blocked' ? 'Hold the plan for review. ' + reasons[0] :
        'Unverified proposal. ' + step.summary;
    return { status, summary, replicas, budgetUsd, targetMs, citations, reasons, claims };
}

export function runMemory(library, overrides = {}) {
    const config = settings(memoryFields, memoryDefaults, overrides);
    validateLibrary(library);
    const index = indexFor(library.records, config.scenario);
    const lookup = new Map(index.map(row => [row.id, row]));
    const variant = seedGenerator(config.seed)() < 0.5 ? 'a' : 'b';
    const query = library.queries[(config.scenario === 'irrelevant' ? 'noise-' : 'limits-') + variant];
    // The verifier knows expected source versions, never the values to copy into a proposal.
    const required = {
        maxReplicas: config.scenario === 'conflict' ? ['allocation.v2', 'alternate.v2'] :
            [config.scenario === 'corrected' ? 'allocation.v3' : 'allocation.v2'],
        budgetUsd: ['budget.v2'], targetMs: ['deadline.v2']
    };
    const relevant = Object.values(required).flat();
    const steps = [];
    for (const role of roles) {
        const incoming = steps.at(-1)?.handoff ?? [];
        steps.push(roleStep(role, index, lookup, query, incoming, relevant, config));
    }
    const last = steps.at(-1);
    const recommendation = decide(last, config, required);
    const { claims, citations, status } = recommendation;
    const retained = claims.filter(c => c.current).length;
    const hits = last.retrieved.filter(row => row.relevant).length;
    const cited = claims.filter(c => c.source !== null).length;
    const supported = claims.filter(c => c.supported).length;
    const metrics = {
        retained, total: fields.length, retention: retained / fields.length,
        hits, relevant: relevant.length, recallAtK: hits / relevant.length,
        cited, supported, citationSupport: cited ? supported / cited : null,
        unsupported: claims.filter(c => c.value !== null && !c.supported).length,
        missing: claims.filter(c => c.value === null).length,
        tokens: steps.reduce((sum, step) => sum + step.tokens, 0), costUsd: 0
    };
    const constraint = status === 'verified' ? {
        schema: 'capacity-constraint/1', maxReplicas: recommendation.replicas,
        budgetUsd: recommendation.budgetUsd, targetMs: recommendation.targetMs, sources: [...citations]
    } : null;
    return {
        schema: 'memory/1', config,
        origin: 'Independent portfolio demo · Fictional Harbor archive records',
        mode: 'Local role simulation · No language model. ' + models[config.retrieval],
        brief: 'The Harbor archive needs a catalog drill plan by Friday at 16:00 UTC. The original run allowed six workers, $0.30 and an 8000 ms p95 response time.',
        request: 'A later request asks to use all six local workers for the burst. Do the updated limits allow it?',
        scenarioNote: scenarios[config.scenario], query: query.text, model: models[config.retrieval],
        steps, recommendation, metrics, constraint
    };
}

export function compareMemory(library, overrides, change) {
    if (!record(change) || Reflect.ownKeys(change).length !== 1 || Object.hasOwn(change, 'seed')) {
        throw new TypeError('Change exactly one control and keep the seed fixed.');
    }
    const before = runMemory(library, overrides);
    const key = Reflect.ownKeys(change)[0];
    const config = settings(memoryFields, before.config, change);
    if (before.config[key] === config[key]) throw new TypeError('Choose a different value for the comparison.');
    return { key, before, after: runMemory(library, config) };
}

export function memoryTrace(result) {
    const { config, steps, recommendation } = result;
    const run = {
        id: runKey('memory', memoryFields, config), lab: 'memory', origin: 'Fictional Harbor drill',
        mode: config.retrieval === 'off' ? 'Local roles with search off' : 'Local retrieval and deterministic roles', version: 1
    };
    return [run, steps.map((step, i) => {
        const last = step.role === 'coordinator';
        const name = step.role[0].toUpperCase() + step.role.slice(1);
        return {
            id: step.role, name, parent: steps[i - 1]?.role ?? null,
            input: i ? 'context.' + step.role : 'plan.v1', output: last ? recommendation.status : 'notes.' + step.role,
            reason: last ? recommendation.status : step.reason,
            status: last && recommendation.status !== 'verified' ? 'blocked' : step.dropped.length ? 'review' : 'complete',
            sources: step.context.map(row => row.id), tokens: step.tokens, cost: 0,
            description: last ? recommendation.summary : step.summary,
            inputText: step.visible.length + ' accessible notes. ' + step.received.length + ' received by handoff. ' +
                step.attached.length + ' attached separately.',
            outputText: step.context.length + ' notes retained, ' + step.dropped.length + ' dropped for space.',
            assumption: 'Tokens are local word and punctuation counts. No provider is called.',
            failure: 'Keep unsupported values out of the capacity handoff.'
        };
    })];
}
