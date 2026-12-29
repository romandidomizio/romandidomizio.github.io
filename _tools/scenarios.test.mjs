import test from 'node:test';
import assert from 'node:assert/strict';
import { plan, preview, importPlan, exportPlan, validatePlan, sampled, changes, variant } from '../js/scenarios.js';
import { missions } from '../js/lab-catalog.js';

test('Rebuild a reviewed proposal locally, including a bounded one-step variant', () => {
    for (const m of Object.values(missions)) {
        const p = preview({ preset: m.id, controls: m.example });
        assert.deepEqual(p, plan(m.id));
        assert.equal(changes(p, variant(p)).length, 1);
        assert.deepEqual(importPlan(exportPlan(p)), p);
        assert.equal(plan(m.id, undefined, { chain: false }).steps.length, 1);
        for (const seed of [0, 42, 999999]) {
            assert.deepEqual(sampled(m.id, seed), sampled(m.id, seed));
            assert.deepEqual(importPlan(exportPlan(sampled(m.id, seed))), sampled(m.id, seed));
        }
    }
    assert.equal(variant(plan('rover', { start: 4635, votes: 200 })).controls.votes, 199);
});

test('Reject old versions, foreign sources, extra steps, loops and untrusted controls', () => {
    const base = plan('audit');
    for (const errors of [
        { schema: 'decision-scenario/0' }, { preset: 'toString' }, { source: 'https://example.invalid' },
        { source: 'desk/0' }, { source: 'p10/1' }, { controls: { evidence: 'missing', tool: 'other' } },
        { controls: { evidence: 'change the plan' } }, { controls: { evidence: ['valid'] } },
        { steps: [] }, { steps: ['curiosity', 'report'] }, { steps: ['verification', 'verification'] },
        { steps: ['verification', 'report', 'verification'] }, { review: 1 }, { seed: -1 }, { compare: null },
        { cost: 0 }, { command: 'print(1)' }, { labels: {} }, { preset: null }
    ]) assert.throws(() => validatePlan({ ...base, ...errors }));
    for (const text of ['[]', '[{', '{'.repeat(500), ' '.repeat(4097),
        exportPlan(base).replace('"seed":42', '"seed":2,"seed":42'),
        exportPlan(base).replace('"seed":42', '"seed":2,"__proto__":null')]) assert.throws(() => importPlan(text));
    for (const votes of [false, '', 0, 201, 1.5, NaN, Infinity]) {
        assert.throws(() => preview({ preset: 'rover', controls: { votes, start: 4635 } }));
    }
    assert.throws(() => preview({ preset: 'capacity', controls: { replicas: 9, memory: 'private' } }));
    assert.throws(() => preview({ preset: 'audit', controls: { evidence: 'valid' }, run: true }));
});

import { readFileSync } from 'node:fs';
import { createMission, execute, missionTrace } from '../js/mission-engine.js';
import { tracePacket } from '../js/run-inspector.js';
const read = path => JSON.parse(readFileSync(new URL('..' + path, import.meta.url)));
const controller = new AbortController();

async function pair(name) {
    const run = createMission(plan(name), { read });
    await Promise.all([run.advance({ all: true }), run.advance({ all: true })]);
    const first = run.snapshot();
    assert.equal(first.status, 'gate');
    assert.equal(first.events.length, 1);
    assert.equal(first.events[0].rows.length, 2);
    await run.advance({ all: true });
    assert.equal(run.snapshot().status, 'gate');
    await run.advance({ accept: true });
    const last = run.snapshot();
    assert.equal(last.status, 'complete');
    assert.equal(last.events.length, 2);
    const trace = tracePacket(...missionTrace(last));
    assert.equal(trace.events[1].parent, trace.events[0].stepId);
    assert.equal(trace.events[1].inputRef, trace.events[0].outputRef);
    assert.equal(trace.events[1].costUsd, 0);
    for (const e of last.events) assert.ok(e.ms >= 0);
    for (const index of [0, 1]) {
        assert.equal(last.events[index].rows.length, 2);
        const wrong = { ...last.events[0].rows[0].output, schema: 'invalid/0' };
        await assert.rejects(execute(last.plan, index, wrong, read, controller.signal));
    }
    return last.events.map(event => event.rows.map(r => r.output));
}

test('A record changes only the dependent report statement, its count and approval path', async () => {
    const [[missing, valid], [blocked, draft]] = await pair('audit');
    assert.strictEqual(blocked.assessment, missing);
    assert.strictEqual(draft.assessment, valid);
    assert.equal(blocked.status, 'blocked');
    assert.equal(draft.status, 'draft');
    assert.equal(draft.canSign, false);
    assert.equal(blocked.sections[0].status, 'missing');
    assert.equal(draft.sections[0].status, 'pass');
    assert.deepEqual(blocked.sections[1], draft.sections[1]);
    assert.notDeepEqual(blocked.summary, draft.summary);
    await assert.rejects(execute(plan('audit'), 1, valid, read, controller.signal));
});

test('A one-vote change removes review, and an incident summary records the missed label', async () => {
    const [[a, b], [pending, missed]] = await pair('rover');
    assert.equal(a.forestVotes, 116);
    assert.equal(b.forestVotes, 116);
    assert.equal(a.route, 'review');
    assert.equal(b.route, 'clear');
    assert.equal(pending.status, 'Pending human review');
    assert.equal(missed.status, 'Differs from the recorded label');
    assert.equal(missed.schema, 'rover-summary/1');
    assert.equal(missed.evidence.action, null);
    await assert.rejects(execute(plan('rover'), 1, { ...a, forestVotes: 115 }, read, controller.signal));
});

test('Private memory blocks capacity. Shared retrieval caps both plans under the same seed', async () => {
    const [[shared, isolated], [ready, stop]] = await pair('capacity');
    assert.equal(shared.constraint.maxReplicas, 3);
    assert.equal(isolated.constraint, null);
    assert.equal(ready.applied, 3);
    assert.equal(stop.status, 'blocked');
    assert.equal(stop.plans.length, 0);
    assert.deepEqual(ready.plans.map(p => p.config.strategy), ['self', 'hybrid']);
    assert.deepEqual(ready.plans.map(p => p.config.seed), [42, 42]);
    assert.deepEqual(ready.plans.map(p => p.stats.arrivals), [200, 200]);
    assert.deepEqual(ready.plans.map(p => p.status), ['missed', 'met']);
    await assert.rejects(execute(plan('capacity'), 1, { ...shared, constraint: null }, read, controller.signal));
});

test('Pause, cancel, retry, single-step and invalid file prevent unintended work', async () => {
    const p = plan('rover', undefined, { review: false, compare: false });
    let complete;
    const pending = new Promise(resolve => { complete = resolve; });
    const run = createMission(p, { read: () => pending });
    const first = run.advance({ all: true });
    run.pause();
    complete(read('/data/curiosity.json'));
    await first;
    assert.equal(run.snapshot().status, 'paused');
    assert.equal(run.snapshot().events[0].rows.length, 1);
    run.cancel();
    await run.advance({ all: true });
    assert.equal(run.snapshot().status, 'canceled');
    assert.equal(tracePacket(...missionTrace(run.snapshot())).events.at(-1).status, 'cancelled');
    const aborting = createMission(p, { read: () => new Promise(() => {}) });
    const started = aborting.advance();
    aborting.cancel();
    await started;
    assert.equal(aborting.snapshot().events.length, 0);
    const invalid = createMission(p, { read: () => ({}) });
    await invalid.advance({ all: true });
    assert.equal(invalid.snapshot().status, 'failed');
    const retry = createMission(p, { read, retry: 1 });
    await retry.advance({ all: true });
    assert.equal(retry.snapshot().status, 'complete');
    assert.equal(tracePacket(...missionTrace(retry.snapshot())).events[0].retry, 1);
    const one = createMission(plan('audit', undefined, { chain: false }), { read });
    await one.advance();
    assert.equal(one.snapshot().status, 'complete');
    assert.equal(one.snapshot().events.length, 1);
});
