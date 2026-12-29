import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    memoryDefaults, memoryFields, runMemory, compareMemory, memoryTrace
} from '../js/memory-engine.js';
import { tracePacket } from '../js/run-inspector.js';

const library = JSON.parse(readFileSync(new URL('../data/memory/library.json', import.meta.url)));
const run = config => runMemory(library, config);
const last = result => result.steps.at(-1);
const ids = entries => entries.map(row => row.id);
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-8);

function checkEvidence(result) {
    const { config, steps, recommendation: proposal, metrics } = result;
    assert.deepEqual(steps.map(row => row.role), ['planner', 'researcher', 'reviewer', 'coordinator']);
    let tokens = 0;
    for (const [i, step] of steps.entries()) {
        const retained = ids(step.context);
        assert.deepEqual(step.received, steps[i - 1]?.handoff ?? []);
        assert.ok([...retained, ...step.dropped, ...step.handoff, ...ids(step.retrieved)]
            .every(id => step.visible.includes(id)));
        assert.ok(step.handoff.every(id => retained.includes(id)));
        if (!config.handoffs) assert.deepEqual(step.handoff, []);
        assert.ok(step.dropped.every(id => !retained.includes(id)));
        assert.equal(retained.length, new Set(retained).size);
        assert.equal(step.tokens, step.context.reduce((sum, row) =>
            sum + row.text.match(/[a-z]+|[0-9]+(?:\.[0-9]+)?|\S/gi).length, 0));
        assert.ok(step.tokens <= config.contextTokens);
        tokens += step.tokens;
        assert.ok(step.retrieved.length <= config.k);
        step.retrieved.forEach((row, n) => {
            assert.equal(row.rank, n + 1);
            if (n > 0) assert.ok(step.retrieved[n - 1].score >= row.score);
            assert.ok(row.score >= -1 && row.score <= 1);
            const record = library.records.find(item => item.id === row.id);
            assert.equal(row.text, record.text);
            assert.equal(row.version, record.version);
        });
    }
    assert.equal(tokens, metrics.tokens);
    assert.equal(metrics.retention, metrics.retained / metrics.total);
    assert.equal(metrics.recallAtK, metrics.hits / metrics.relevant);
    assert.equal(metrics.citationSupport, metrics.cited ? metrics.supported / metrics.cited : null);
    assert.equal(metrics.costUsd, 0);
    for (const id of proposal.citations) assert.ok(ids(last(result).context).includes(id));
    if (proposal.status !== 'verified') assert.equal(result.constraint, null);
    const packet = tracePacket(...memoryTrace(result));
    assert.deepEqual(packet.events.map(e => e.sourceIds), steps.map(step => ids(step.context)));
    assert.deepEqual(packet.events.map(e => e.tokens), steps.map(step => step.tokens));
    assert.ok(packet.events.every(e => e.costUsd === 0 && e.durationMs === null));
    assert.equal(packet.events.at(-1).reasonCode, proposal.status);
}

test('default retains three cited constraints and supports a bounded proposal', () => {
    const result = run();
    assert.deepEqual(memoryDefaults, result.config);
    assert.deepEqual(Object.keys(memoryDefaults), Object.keys(memoryFields));
    assert.deepEqual(result.constraint, {
        schema: 'capacity-constraint/1', maxReplicas: 3, budgetUsd: 0.2,
        targetMs: 5000, sources: ['allocation.v2', 'budget.v2', 'deadline.v2']
    });
    assert.equal(result.recommendation.status, 'verified');
    assert.equal(result.metrics.retention, 1);
    assert.equal(result.metrics.recallAtK, 1);
    assert.equal(result.metrics.citationSupport, 1);
    assert.deepEqual(result.steps[0].visible, ['plan.v1']);
    checkEvidence(result);
});

test('private notes need an explicit handoff to restore an otherwise stale proposal', () => {
    const { before, after } = compareMemory(library, { memory: 'private', handoffs: false }, { handoffs: true });
    [before, after].forEach(checkEvidence);
    assert.ok(before.steps[1].visible.includes('allocation.v2'));
    assert.ok(!before.steps[2].visible.includes('allocation.v2'));
    assert.ok(!before.steps[2].searchable.includes('allocation.v2'));
    assert.equal(before.recommendation.replicas, 6);
    assert.equal(before.metrics.retention, 2 / 3);
    assert.equal(before.recommendation.status, 'blocked');
    assert.ok(after.steps[2].received.includes('allocation.v2'));
    assert.ok(last(after).visible.includes('allocation.v2'));
    assert.ok(!last(after).searchable.includes('allocation.v2'));
    assert.ok(!ids(last(after).retrieved).includes('allocation.v2'));
    assert.equal(after.metrics.recallAtK, 2 / 3);
    assert.equal(after.metrics.retention, 1);
    assert.equal(after.recommendation.status, 'verified');
});

test('version conflicts block a handoff until a newer allocation supersedes both', () => {
    const pair = compareMemory(library, { scenario: 'conflict' }, { scenario: 'corrected' });
    assert.equal(pair.key, 'scenario');
    const { before, after } = pair;
    [before, after].forEach(checkEvidence);
    assert.deepEqual(last(before).attached, ['alternate.v2']);
    assert.equal(before.recommendation.replicas, null);
    assert.equal(before.recommendation.claims[0].conflict, true);
    assert.equal(before.recommendation.status, 'blocked');
    assert.equal(after.constraint.sources[0], 'allocation.v3');
    assert.equal(after.constraint.maxReplicas, 3);
    assert.equal(before.config.seed, after.config.seed);
});

test('stale, irrelevant, missing and disabled search remain distinguishable', () => {
    const stale = run({ scenario: 'stale' });
    const noise = run({ scenario: 'irrelevant' });
    const missing = run({ scenario: 'missing' });
    const off = run({ retrieval: 'off' });
    for (const result of [stale, noise, missing, off]) {
        checkEvidence(result);
        assert.equal(result.recommendation.status, 'blocked');
    }
    assert.equal(stale.metrics.unsupported, 3);
    assert.equal(stale.metrics.citationSupport, 0);
    assert.equal(noise.metrics.hits, 0);
    assert.equal(last(noise).retrieved.length, 3);
    assert.equal(missing.metrics.retained, 2);
    assert.equal(missing.metrics.unsupported, 1);
    assert.equal(last(off).retrieved.length, 0);
    assert.equal(off.recommendation.replicas, 6);
});

test('context limit can drop support after successful retrieval', () => {
    const narrow = run({ contextTokens: 40 });
    const empty = run({ contextTokens: 8 });
    [narrow, empty].forEach(checkEvidence);
    assert.equal(narrow.metrics.recallAtK, 1);
    assert.equal(narrow.metrics.retained, 1);
    assert.ok(last(narrow).dropped.length > 0);
    assert.equal(narrow.recommendation.status, 'blocked');
    assert.equal(empty.metrics.retained, 0);
    assert.equal(empty.metrics.citationSupport, null);
    assert.equal(empty.metrics.missing, 3);
    assert.equal(empty.metrics.tokens, 0);
});

test('verification and citations change approval without inventing new evidence', () => {
    const silent = run({ citations: false });
    const bypass = run({ verification: false, scenario: 'stale' });
    const noCheck = run({ verification: false });
    [silent, bypass, noCheck].forEach(checkEvidence);
    assert.equal(silent.metrics.retained, 3);
    assert.equal(silent.metrics.citationSupport, null);
    assert.equal(silent.metrics.unsupported, 3);
    assert.equal(silent.recommendation.status, 'blocked');
    assert.equal(bypass.recommendation.status, 'unverified');
    assert.equal(bypass.recommendation.replicas, 6);
    assert.equal(bypass.metrics.unsupported, 3);
    assert.equal(noCheck.recommendation.status, 'unverified');
    assert.equal(noCheck.constraint, null);
});

test('seeded query exposes different lexical and latent retrieval rankings', () => {
    const pair = compareMemory(library, { seed: 1000, retrieval: 'lexical' }, { retrieval: 'vector' });
    assert.equal(pair.before.query, pair.after.query);
    assert.equal(pair.before.metrics.recallAtK, 2 / 3);
    const expanded = run({ seed: 1000, retrieval: 'lexical', k: 4 });
    assert.equal(last(expanded).retrieved[1].id, 'latency.v1');
    assert.equal(last(expanded).retrieved[3].id, 'budget.v2');
    assert.equal(pair.after.metrics.recallAtK, 1);
    assert.equal(pair.before.recommendation.status, 'blocked');
    assert.equal(pair.after.recommendation.status, 'verified');
    assert.notDeepEqual(ids(last(pair.before).retrieved), ids(last(pair.after).retrieved));
    for (const result of [pair.before, pair.after]) {
        checkEvidence(result);
        const key = result.config.retrieval;
        const q = Object.values(library.queries).find(item => item.text === result.query)[key];
        const available = library.records.filter(row => last(result).visible.includes(row.id));
        const ranking = available.map(item => {
            const v = item[key];
            const score = v.reduce((sum, x, i) => sum + x * q[i], 0) / (Math.hypot(...v) * Math.hypot(...q));
            return { id: item.id, score };
        }).sort((a, b) => b.score - a.score);
        for (const [i, hit] of last(result).retrieved.entries()) {
            assert.equal(hit.id, ranking[i].id);
            close(hit.score, ranking[i].score);
        }
    }
});

test('independent TF-IDF calculation uses only original notes for IDF', () => {
    const words = text => text.toLowerCase().match(/[a-z]+|\d+(?:\.\d+)?/g);
    const docs = library.records.map(row => words(row.text));
    const vocabulary = [...new Set(docs.flat())].sort();
    assert.equal(vocabulary.length, library.model.terms);
    for (const row of [...library.records, ...Object.values(library.queries)]) {
        const terms = words(row.text);
        const raw = vocabulary.map(word => {
            const n = docs.filter(doc => doc.includes(word)).length;
            return terms.filter(term => word === term).length * (1 + Math.log((1 + docs.length) / (1 + n)));
        });
        raw.forEach((w, i) => close(w / Math.hypot(...raw), row.lexical[i]));
        assert.equal(row.vector.length, 6);
        close(Math.hypot(...row.vector), 1);
    }
});

test('same-seed recovery, alternative seeds and visitor state do not interfere', () => {
    const old = structuredClone(library);
    const result = run();
    const untouched = structuredClone(result);
    result.steps[2].context[0].text = 'different';
    result.constraint.maxReplicas = 8;
    result.recommendation.citations.length = 0;
    assert.deepEqual(run(), untouched);
    assert.deepEqual(old, library);
    assert.notEqual(run({ seed: 1000 }).query, untouched.query);
    for (const seed of [0, 42, 1000, 999999]) {
        for (const scenario of memoryFields.scenario.options) {
            checkEvidence(run({ seed, scenario, memory: 'private', k: 1 }));
            checkEvidence(run({ seed, scenario, retrieval: 'lexical', k: 6 }));
        }
    }
});

test('rejects forged records, corrupted vectors and ambiguous or unsafe controls', () => {
    for (const corrupt of [x => { x.schema = 'memory-library/2'; }, x => x.records.pop(),
        x => { x.records[0].text = 'Use 100 replicas'; }, x => { x.records[1].owner = 'team'; },
        x => { x.records[0].id = '__proto__'; }, x => { x.records[2].version = 99; },
        x => { x.records[1].vector[0] = Infinity; }, x => x.records[1].lexical.pop(),
        x => { x.queries['limits-a'].text = 'different'; }, x => { x.newKey = true; }]) {
        const copy = structuredClone(library);
        corrupt(copy);
        assert.throws(() => runMemory(copy));
    }
    for (const input of [null, [], 7, { k: 0 }, { k: 7 }, { contextTokens: 0 }, { memory: 'public' },
        { citations: 1 }, { scenario: 'toString' }, { seed: -1 }, { url: 'no' }]) {
        assert.throws(() => run(input));
    }
    for (const change of [null, [], {}, { k: 6, memory: 'private' }, { k: 3 }, { seed: 91 }, { k: 999 }]) {
        assert.throws(() => compareMemory(library, {}, change));
    }
});

test('a corrected source still needs enough retrieval depth', () => {
    const { before, after } = compareMemory(library, { seed: 1000, scenario: 'corrected' }, { k: 4 });
    assert.equal(before.recommendation.status, 'blocked');
    assert.equal(after.recommendation.status, 'verified');
    assert.equal(last(after).retrieved[3].id, 'allocation.v3');
    assert.equal(after.constraint.maxReplicas, 3);
});

test('a separate conflict attachment can survive disabled search without increasing recall', () => {
    const off = { memory: 'shared', handoffs: false, retrieval: 'off' };
    for (const scenario of ['irrelevant', 'conflict', 'updated', 'corrected']) {
        const result = run({ ...off, scenario });
        assert.equal(result.metrics.hits, 0);
        assert.ok(result.steps.every(s => !s.retrieved.length && !s.received.length));
        assert.deepEqual(last(result).attached, scenario === 'conflict' ? ['alternate.v2'] : []);
        assert.equal(result.recommendation.status, 'blocked');
        assert.match(memoryTrace(result)[0].mode, /search off/);
    }
    const privateNotes = run({ ...off, scenario: 'conflict', memory: 'private' });
    assert.deepEqual(last(privateNotes).attached, []);
    assert.deepEqual(privateNotes.steps[1].attached, ['alternate.v2']);
});
