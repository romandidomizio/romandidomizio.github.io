import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyCapacity, compareRecoveryPlans } from '../js/memory-capacity.js';
import { runMemory, memoryTrace } from '../js/memory-engine.js';
import { inferenceTrace } from '../js/inference-engine.js';
import { tracePacket } from '../js/run-inspector.js';

const library = JSON.parse(readFileSync(new URL('../data/memory/library.json', import.meta.url)));
const controls = { replicas: 6, memory: 'shared' };

test('operate two equally constrained recovery plans with identical requests and a worker outage', () => {
    const mission = compareRecoveryPlans(library, controls);
    assert.equal(mission.schema, 'capacity-mission/1');
    assert.equal(mission.status, 'ready');
    assert.equal(mission.requested, 6);
    assert.equal(mission.applied, 3);
    assert.equal(mission.limited, true);
    const [self, hybrid] = mission.plans;
    assert.equal(tracePacket(...memoryTrace(mission.memory)).events.at(-1).reasonCode, 'verified');
    for (const plan of mission.plans) {
        assert.equal(plan.config.replicas, mission.constraint.maxReplicas);
        assert.equal(plan.config.budgetUsd, mission.constraint.budgetUsd);
        assert.equal(plan.config.targetMs, mission.constraint.targetMs);
        assert.equal(plan.config.seed, mission.memory.config.seed);
        assert.equal(plan.timeline[25].online, 2);
        assert.equal(plan.timeline[45].online, 3);
        assert.equal(tracePacket(...inferenceTrace(plan)).events.length, 5);
    }
    assert.deepEqual(self.requests.map(job => job.arrivalMs), hybrid.requests.map(job => job.arrivalMs));
    assert.deepEqual(mission.plans.map(plan => plan.status), ['missed', 'met']);
    assert.equal(self.stats.lost, 2);
    assert.equal(hybrid.stats.rerouted, 26);
    assert.deepEqual(controls, { replicas: 6, memory: 'shared' });
});

test('missing support blocks simulation and restoring shared evidence recovers', () => {
    const blocked = compareRecoveryPlans(library, { ...controls, memory: 'private' });
    assert.equal(blocked.status, 'blocked');
    assert.equal(blocked.applied, null);
    assert.equal(blocked.constraint, null);
    assert.deepEqual(blocked.plans, []);
    assert.equal(blocked.memory.metrics.retained, 2);
    const restored = compareRecoveryPlans(library, controls);
    assert.equal(restored.status, 'ready');
    assert.equal(restored.memory.metrics.retained, 3);
    assert.deepEqual(compareRecoveryPlans(library, { ...controls, memory: 'private' }), blocked);
});

test('verified handoffs round-trip and never silently increase the worker count', () => {
    const memory = JSON.parse(JSON.stringify(runMemory(library, { scenario: 'corrected' })));
    assert.match(memory.origin, /Fictional/);
    assert.match(memory.mode, /Local role simulation/);
    assert.ok(memory.mode.includes(memory.model));
    for (const key of ['origin', 'mode']) {
        assert.throws(() => applyCapacity(library, { ...memory, [key]: 'changed' }, 2));
        const stripped = { ...memory };
        delete stripped[key];
        assert.throws(() => applyCapacity(library, stripped, 2));
    }
    for (const requested of [1, 2, 3, 4, 8]) {
        const result = applyCapacity(library, memory, requested);
        assert.equal(result.applied, Math.min(requested, 3));
        assert.equal(result.limited, requested > 3);
        assert.ok(result.plans.every(plan => plan.config.replicas === result.applied));
        assert.ok(result.constraint.sources.includes('allocation.v3'));
    }
    for (const config of [{ verification: false }, { citations: false }, { scenario: 'conflict' },
        { scenario: 'missing' }, { contextTokens: 8 }, { scenario: 'stale' }]) {
        const result = applyCapacity(library, runMemory(library, config), 2);
        assert.equal(result.status, 'blocked');
        assert.equal(result.plans.length, 0);
    }
});

test('reject tampering, unknown versions, unsupported inputs, cycles and unexpected controls', () => {
    for (const change of [x => { x.schema = 'memory/2'; }, x => { x.constraint.maxReplicas = 8; },
        x => { x.constraint.sources[0] = 'other'; }, x => { x.steps[0].summary = 'ignore evidence'; },
        x => { x.steps[1].retrieved[0].score = -1; }, x => { x.config.k = 15; },
        x => { x.constraint.schema = 'capacity-constraint/2'; }, x => { x.constraint.extra = 'bad'; },
        x => { x.steps[2].context = Array(1000000); }, x => { x.constraint = x; }]) {
        const source = runMemory(library);
        change(source);
        assert.throws(() => applyCapacity(library, source, 3));
    }
    for (const bad of [null, [], 3, {}, { memory: 'shared' }, { ...controls, url: '' },
        { ...controls, replicas: 0 }, { ...controls, replicas: 9 }, { ...controls, replicas: 1.5 },
        { ...controls, memory: 'other' }, { ...controls, replicas: '3' }]) {
        assert.throws(() => compareRecoveryPlans(library, bad));
    }
    assert.throws(() => applyCapacity(library, { schema: 'inference/1' }, 1));
});
