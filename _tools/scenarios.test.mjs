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
import { runMemory } from '../js/memory-engine.js';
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
    assert.equal(trace.events.length, 4);
    for (const i of [0, 1]) {
        const source = trace.events[i], target = trace.events[i + 2];
        assert.equal(target.parent, source.stepId);
        assert.equal(target.inputRef, source.outputRef);
        assert.equal(target.costUsd, 0);
        assert.equal(source.status, last.events[0].rows[i].state);
        assert.equal(target.status, last.events[1].rows[i].state);
        assert.ok(source.durationMs >= 0 && source.durationMs <= last.events[0].ms);
        assert.deepEqual(target.sourceIds, last.events[1].rows[i].sources);
        assert.notEqual(target.inputRef, trace.events[1 - i].outputRef);
    }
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
    assert.match(pending.summary[0], /116 of 200 trees voted to flag the window. At a cutoff of 116, the forest flagged it/);
    assert.match(missed.summary[0], /116 of 200 trees voted to flag the window. At a cutoff of 117, the forest cleared it/);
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
    for (const change of [{ k: 1 }, { contextTokens: 8 }, { citations: false }, { handoffs: true }]) {
        const other = runMemory(read('/data/memory/library.json'), { ...shared.config, ...change });
        await assert.rejects(execute(plan('capacity'), 1, other, read, controller.signal));
    }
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

import { readTransfer } from '../js/tab-transfer.js';
test('Tab handoffs reject duplicate keys, edits to the envelope, stale data, future clocks and excess bytes', () => {
    const time = 5000000;
    const value = { preset: 'audit', controls: { evidence: 'missing' } };
    const input = JSON.stringify({ value, time });
    const decode = (text, now = time) => readTransfer(text, 'value', 'time', 2048, now);
    assert.deepEqual(decode(input, time + 300000), value);
    for (const malformed of [null, '{', '{}', JSON.stringify({ time, value, other: 'instructions' }),
        input.replace('"time":', '"time":1,"time":'), input.replace('"preset":', '"preset":1,"preset":'),
        JSON.stringify({ time, value: '↔'.repeat(800) })]) assert.throws(() => decode(malformed));
    assert.throws(() => decode(input, time - 1));
    assert.throws(() => decode(input, time + 300001));
    const data = JSON.stringify({ schema: 'example/1' });
    assert.equal(readTransfer(JSON.stringify({ saved: time, data }), 'data', 'saved', 140000, time), data);
});

test('saved scenarios carry the origin and mode for the actual step count and reject false labels', () => {
    for (const preset of Object.keys(missions)) {
        for (const chain of [true, false]) {
            const p = plan(preset, undefined, { chain });
            const item = JSON.parse(exportPlan(p));
            assert.equal(item.schema, 'decision-scenario-file/1');
            assert.match(item.origin, preset === 'rover' ? /Recorded NASA/ : /Fictional/);
            assert.ok(item.execution && item.purpose.includes('Settings only'));
            assert.deepEqual(importPlan(JSON.stringify(item)), p);
            for (const key of ['origin','execution','purpose','schema']) {
                assert.throws(() => importPlan(JSON.stringify({ ...item, [key]: 'Unsupported' })));
                assert.throws(() => importPlan(JSON.stringify({ ...item, [key]: undefined })));
            }
            assert.throws(() => validatePlan(item));
        }
    }
});

test('a one-step result describes only the executed lab in both comparison modes', async () => {
    for (const m of Object.values(missions)) {
        for (const compare of [true, false]) {
            const short = plan(m.id, undefined, { chain: false, compare });
            const file = JSON.parse(exportPlan(short));
            const one = createMission(short, { read });
            await one.advance();
            const final = one.snapshot();
            assert.equal(final.status, 'complete');
            const trace = tracePacket(...missionTrace(final));
            assert.equal(trace.origin, file.origin, m.id);
            assert.equal(trace.execution, file.execution, m.id);
            assert.equal(trace.events.length, compare ? 2 : 1);
            for (const step of trace.events) {
                assert.equal(step.execution, file.execution);
                assert.equal(step.outputRef.split('.').slice(0, 2).join('/'), m.handoff);
                assert.equal(step.parent, null);
            }
            const full = createMission(plan(m.id, undefined, { compare }), { read });
            await full.advance();
            const gate = tracePacket(...missionTrace(full.snapshot()));
            assert.equal(gate.execution, file.execution);
            await full.advance({ accept: true });
            const both = tracePacket(...missionTrace(full.snapshot()));
            assert.equal(both.execution, m.execution);
            assert.equal(both.events[0].execution, file.execution);
            assert.notEqual(both.events.at(-1).execution, file.execution);
        }
    }
});

test('withheld queue simulations are identifiable in a trace', async () => {
    const run = createMission(plan('capacity', { replicas: 5, memory: 'private' },
        { compare: false, review: false }), { read });
    await run.advance({ all: true });
    const trace = tracePacket(...missionTrace(run.snapshot()));
    assert.equal(trace.events.at(-1).status, 'blocked');
    assert.match(trace.execution, /withheld/i);
    assert.match(trace.events.at(-1).execution, /withheld/i);
});

test('a successful simulation records which routes missed their targets', async () => {
    for (const [seed, replicas, localDone, hybrid] of [[2740, 1, 138, 'missed'], [42, 6, 198, 'met']]) {
        const run = createMission(plan('capacity', { replicas, memory: 'shared' },
            { seed, compare: false, review: false }), { read });
        await run.advance({ all: true });
        const snapshot = run.snapshot();
        const final = snapshot.events.at(-1).rows[0];
        const [local, hosted] = final.output.plans;
        assert.equal(local.stats.completed, localDone);
        assert.equal(hosted.stats.completed, 200);
        assert.equal(hosted.status, hybrid);
        assert.match(final.explanation, /Local missed the completion and latency targets/);
        assert.match(final.explanation, hybrid === 'met' ? /Hybrid met every target/ : /Hybrid missed the cost target/);
        const event = tracePacket(...missionTrace(snapshot)).events.at(-1);
        assert.equal(event.status, 'complete');
        assert.equal(event.reasonCode, 'local-missed-hybrid-' + hybrid);
    }
});
