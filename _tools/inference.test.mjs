import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    inferenceDefaults, inferenceFields, simulateInference, compareInference, inferenceTrace
} from '../js/inference-engine.js';
import { tracePacket } from '../js/run-inspector.js';

const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-10, String(a) + ' vs ' + b);
const packet = result => tracePacket(...inferenceTrace(result));

function checkAccounting(result) {
    const { config: c, stats: s, timeline, requests, costs } = result;
    assert.equal(requests.length, c.rps * (40 + 20 * c.burst));
    assert.equal(s.arrivals, requests.length);
    assert.equal(new Set(requests.map(job => job.id)).size, requests.length);
    assert.equal(s.arrivals, s.completed + s.failed + s.inFlight);
    assert.equal(s.inFlight, s.queued + s.running);
    assert.equal(s.completed, s.localCompleted + s.hostedCompleted);
    assert.equal(s.interrupted, requests.filter(job => job.interrupted).length);
    assert.equal(s.lost, requests.filter(job => job.interrupted && job.state === 'failed').length);
    for (const [key, reason] of [['noWorker', 'no-worker'], ['noMemory', 'no-memory']]) {
        assert.equal(s[key], requests.filter(job => job.state === 'failed' && job.reason === reason).length);
    }
    const successful = requests.filter(job => job.state === 'completed');
    assert.equal(s.completed, successful.length);
    assert.equal(s.failed, requests.filter(job => job.state === 'failed').length);
    assert.equal(s.queued, requests.filter(job => job.state === 'queued').length);
    assert.equal(s.running, requests.filter(job => job.state === 'running').length);
    assert.equal(s.rerouted, requests.filter(job => job.rerouted).length);
    assert.equal(timeline.length, 91);
    for (const row of timeline) {
        assert.equal(row.arrivals, row.completed + row.failed + row.inFlight);
        assert.equal(row.inFlight, row.queued + row.running);
        assert.equal(row.failed, row.noWorker + row.noMemory + row.lost);
        assert.ok(row.queued <= s.peakQueue && row.running >= 0);
        if (row.second > 0) {
            const previous = timeline[row.second - 1];
            for (const key of ['arrivals', 'completed', 'failed', 'lost', 'noMemory', 'noWorker', 'rerouted']) assert.ok(previous[key] <= row[key]);
        }
    }
    for (const key of ['arrivals', 'completed', 'failed', 'inFlight', 'queued', 'running', 'rerouted', 'lost', 'noMemory', 'noWorker']) {
        assert.equal(timeline.at(-1)[key], s[key]);
    }
    const hosted = requests.filter(job => job.route === 'hosted').length;
    close(costs.hostedUsd, hosted * (c.context * c.inputUsdMillion + c.output * c.outputUsdMillion) / 1e6);
    close(costs.localUsd, c.strategy === 'hosted' ? 0 : c.replicas * c.workerUsdHour * 90 / 3600);
    close(costs.totalUsd, costs.hostedUsd + costs.localUsd);
    assert.equal(s.costPerSuccess, s.completed ? costs.totalUsd / s.completed : null);
    assert.equal(s.throughput, successful.length / 90);
    assert.equal(s.outputTokensPerSecond, successful.length * c.output / 90);
    assert.equal(s.withinTarget, s.arrivals ? successful.filter(job => job.latencyMs <= c.targetMs).length / s.arrivals : null);
    for (const job of successful) {
        assert.ok(job.arrivalMs <= job.startedMs && job.startedMs <= job.firstTokenMs);
        assert.ok(job.firstTokenMs <= job.finishedMs && job.finishedMs <= 90000);
        assert.equal(job.ttftMs, job.firstTokenMs - job.arrivalMs);
        assert.equal(job.latencyMs, job.finishedMs - job.arrivalMs);
        assert.ok(job.batchSize > 0 && job.batchSize <= Math.min(c.batch, c.concurrency));
    }
    for (const [field, p50, p95] of [['latencyMs', s.p50Ms, s.p95Ms], ['ttftMs', s.ttftP50Ms, s.ttftP95Ms]]) {
        const sorted = successful.map(job => job[field]).sort((a, b) => a - b);
        assert.equal(p50, sorted[Math.ceil(sorted.length / 2) - 1] ?? null);
        assert.equal(p95, sorted[Math.ceil(sorted.length * 19 / 20) - 1] ?? null);
    }
    assert.ok(s.utilization === null || (s.utilization >= 0 && s.utilization <= 1));
    assert.equal(packet(result).events.length, 5);
}

test('default burst offers a real routing decision under the same arrivals', () => {
    const plans = compareInference();
    for (const plan of plans) {
        checkAccounting(plan);
        assert.deepEqual(plan.requests.map(job => job.arrivalMs), plans[0].requests.map(job => job.arrivalMs));
    }
    const [hosted, self, hybrid] = plans;
    assert.deepEqual(plans.map(p => p.status), ['missed', 'missed', 'met']);
    assert.equal(hosted.stats.completed, 200);
    assert.equal(hosted.stats.costUsd, 0.29696);
    assert.equal(self.stats.lost, 2);
    assert.equal(self.stats.p95Ms, 7916);
    assert.equal(hybrid.stats.rerouted, 26);
    assert.equal(hybrid.stats.costUsd, 0.1286048);
    assert.equal(hybrid.stats.p95Ms, 3579);
    assert.equal(hybrid.stats.completed, 200);
    assert.deepEqual(hybrid.requests.filter(job => job.interrupted).map(job => job.id),
        self.requests.filter(job => job.interrupted).map(job => job.id));
    assert.ok(hybrid.requests.filter(job => job.interrupted).every(job =>
        job.startedMs === 25000 && job.reason === 'retry' && job.state === 'completed'));
    assert.equal(packet(hybrid).events.find(step => step.stepId === 'outage').retry, 2);
    assert.equal(simulateInference({ budgetUsd: 0.1 }).status, 'missed');
    assert.equal(simulateInference({ budgetUsd: 0.3, strategy: 'hosted' }).status, 'met');
});

test('single-token hand case, GiB, threshold equality and break-even units', () => {
    const simple = simulateInference({ rps: 1, burst: 1, context: 1, output: 1, strategy: 'self', replicas: 1, outage: false });
    assert.equal(simple.requests[0].arrivalMs, 252);
    assert.equal(simple.requests[0].ttftMs, 32);
    assert.equal(simple.requests[0].latencyMs, 32);
    assert.equal(simple.stats.completed, 60);
    close(simple.capacity.weightsGiB, 4480000000 / 1073741824);
    close(simple.capacity.kvGiB, 2 / 1024);
    close(simple.capacity.requiredGiB, 4480000000 / 1073741824 + 2 / 1024 + 2);
    const standard = simulateInference();
    close(standard.capacity.kvGiB, 1.0625);
    assert.equal(standard.costs.breakEvenRequests, 61);
    close(standard.costs.breakEvenRps, 0.09 / 0.0014848 / 60);
    assert.equal(simulateInference({ targetMs: 3579 }).status, 'met');
    assert.equal(simulateInference({ targetMs: 3578 }).status, 'missed');
    assert.equal(simulateInference({ strategy: 'self', budgetUsd: 0.09 }).costs.withinBudget, true);
});

test('empty traffic and zero prices do not invent a distribution', () => {
    for (const result of compareInference({ rps: 0, inputUsdMillion: 0, outputUsdMillion: 0 })) {
        checkAccounting(result);
        assert.equal(result.status, 'no-demand');
        assert.equal(result.stats.completion, null);
        assert.equal(result.costs.breakEvenRequests, null);
        assert.equal(result.stats.costPerSuccess, null);
        assert.equal(result.stats.p95Ms, null);
        assert.equal(result.stats.ttftP50Ms, null);
    }
});

test('zero workers and missing memory block local operation and preserve hosted overflow', () => {
    for (const input of [{ replicas: 0 }, { memoryGiB: 1 }]) {
        const [hosted, self, hybrid] = compareInference(input);
        [hosted, self, hybrid].forEach(checkAccounting);
        assert.equal(self.stats.failed, 200);
        assert.equal(self.stats.inFlight, 0);
        assert.equal(self.stats.p95Ms, null);
        assert.equal(self.costs.breakEvenRps, null);
        assert.equal(hybrid.stats.rerouted, 200);
        assert.equal(hybrid.stats.p95Ms, hosted.stats.p95Ms);
        assert.equal(hybrid.stats.localCompleted, 0);
        assert.equal(packet(self).events[1].status, 'blocked');
    }
});

test('queue waits for a recovering worker and a permanent loss fails outstanding arrivals', () => {
    const base = { strategy: 'self', replicas: 1, output: 256 };
    const temporary = simulateInference(base);
    const permanent = simulateInference({ ...base, recover: false });
    const stable = simulateInference({ ...base, outage: false });
    for (const run of [temporary, permanent, stable]) checkAccounting(run);
    assert.equal(temporary.timeline[25].online, 0);
    assert.equal(temporary.timeline[45].online, 1);
    assert.ok(temporary.timeline[44].queued > temporary.timeline[25].queued);
    assert.ok(temporary.stats.queued > 0 && temporary.stats.running > 0);
    assert.equal(permanent.stats.inFlight, 0);
    assert.ok(temporary.stats.completed > permanent.stats.completed);
    assert.ok(stable.stats.completed > temporary.stats.completed);
    assert.ok(!stable.events.some(event => event.kind === 'restore'));
});

test('saturation retains running and unserved jobs without a fake latency', () => {
    const result = simulateInference({
        rps: 20, burst: 6, context: 32768, output: 2048, modelB: 70, memoryGiB: 256, replicas: 3
    });
    checkAccounting(result);
    assert.equal(result.stats.arrivals, 3200);
    assert.equal(result.stats.inFlight, 3200);
    assert.equal(result.stats.completed, 0);
    assert.equal(result.stats.p95Ms, null);
    assert.ok(result.stats.queued > 0);
    assert.ok(result.stats.running > result.stats.queued);
    assert.ok(result.stats.costUsd > 0);
});

test('settings are bounded and comparison rejects unknown routing before applying overrides', () => {
    for (const bad of [null, [], 0, 'x', { strategy: 'unknown' }, { context: 0 }, { modelB: '8' },
        { seed: -1 }, { rps: 1.5 }, { output: 2.00000000001 }, { budgetUsd: 0.001 }, { outage: 1 },
        { memoryGiB: NaN }, { output: Infinity }, { batch: 33 }, { concurrency: 0 }, { workerUsdHour: '1' },
        { constructor: 'new' }, JSON.parse('{"__proto__":{}}'), { url: 'arbitrary' }]) {
        assert.throws(() => simulateInference(bad));
        assert.throws(() => compareInference(bad));
    }
    assert.deepEqual(Object.keys(inferenceDefaults), Object.keys(inferenceFields));
});

test('seeded runs are isolated and every simulated second balances', () => {
    const first = simulateInference();
    const snapshot = structuredClone(first);
    first.requests[0].id = -5;
    first.timeline[1].queued = -1;
    assert.deepEqual(simulateInference(), snapshot);
    assert.notDeepEqual(simulateInference({ seed: 13 }).requests, snapshot.requests);
    for (let seed = 0; seed < 36; seed++) {
        checkAccounting(simulateInference({
            seed, rps: seed % 7, burst: 1 + seed % 6, replicas: seed % 9,
            concurrency: 1 + seed % 11, batch: 1 + seed % 12, memoryGiB: 1 + seed * 3,
            context: 1000 + seed * 321, output: 3 + seed * 33,
            modelB: [3, 8, 13, 32, 70][seed % 5], strategy: ['self', 'hosted', 'hybrid'][seed % 3],
            outage: seed % 3 !== 1, recover: seed % 2 === 0
        }));
    }
});

import { rate, dollars, fmt } from '../js/lab-ui.js';
import { memoryAmount } from '../js/inference-engine.js';
test('Displayed precision preserves the side of a budget, memory or completion boundary', () => {
    const x = simulateInference({ context: 10000, strategy: 'self' }).capacity;
    assert.ok(!x.fits && Number(memoryAmount(x.requiredGiB, x.headroomGiB)) > 16);
    assert.ok(Number(memoryAmount(-x.headroomGiB, x.headroomGiB)) > 0);
    const hosted = simulateInference({ context: 1000, output: 1, inputUsdMillion: 1, outputUsdMillion: 0.01, strategy: 'hosted' });
    assert.equal(hosted.costs.withinBudget, false);
    assert.equal(dollars(hosted.costs.totalUsd), '0.200002');
    assert.match(inferenceTrace(hosted)[1].at(-1).outputText, /\$0\.200002\./);
    assert.equal(dollars(0.00000001), '0.00000001');
    assert.equal(dollars(0.09), '0.09');
    assert.equal(dollars(20), '20.00');
    const near = simulateInference({ strategy: 'self', rps: 20, burst: 6, replicas: 8, modelB: 3, context: 128, output: 1, batch: 1 });
    assert.equal(near.stats.completed, 3199);
    assert.equal(rate(near.stats.completion), '>99.9%');
    assert.equal(rate(1 / 3200), '<0.1%');
    assert.equal(rate(1), '100.0%');
    assert.equal(rate(0), '0.0%');
});

test('the largest burst preserves the export fields and keeps the stopped worker idle', () => {
    const inputs = {
        rps: 20, burst: 6, replicas: 8, memoryGiB: 256, concurrency: 32, batch: 32,
        modelB: 3, context: 1, output: 1, outage: true, recover: true
    };
    const keys = ['id', 'arrivalMs', 'startedMs', 'firstTokenMs', 'finishedMs', 'route', 'state',
        'reason', 'worker', 'batchSize', 'rerouted', 'interrupted', 'reroutedAtMs', 'initialStartMs',
        'ttftMs', 'latencyMs'].sort();
    const plans = compareInference(inputs);
    for (const plan of plans) {
        checkAccounting(plan);
        assert.equal(plan.requests.length, 3200);
        assert.deepEqual(plan.requests.map(j => j.arrivalMs), plans[0].requests.map(j => j.arrivalMs));
        for (const job of plan.requests) assert.deepEqual(Object.keys(job).sort(), keys);
        const firstWorker = plan.requests.filter(j => j.worker === 1);
        assert.equal(firstWorker.length === 0, plan.config.strategy === 'hosted');
        if (firstWorker.length) {
            assert.ok(firstWorker.some(j => j.startedMs < 25000));
            assert.ok(firstWorker.some(j => j.startedMs >= 45000));
            assert.ok(firstWorker.every(j => j.startedMs < 25000 || j.startedMs >= 45000));
        }
    }
});

test('the last idle worker can stop without interrupting any request and still cause failures', () => {
    const plan = { strategy: 'self', replicas: 1, recover: false, seed: 42 };
    const quiet = { ...plan, rps: 1, burst: 1, context: 1, output: 1 };
    const inspect = result => inferenceTrace(result)[1].find(step => step.id === 'outage');
    const idle = simulateInference(quiet);
    checkAccounting(idle);
    assert.equal(idle.timeline[25].online, 0);
    assert.equal(idle.timeline[25].noWorker, 0);
    assert.equal(idle.timeline[26].noWorker, 1);
    assert.equal(idle.stats.completed, 25);
    assert.equal(idle.stats.noWorker, 35);
    assert.equal(idle.stats.interrupted, 0);
    assert.equal(inspect(idle).status, 'failed');
    assert.equal(inspect(idle).retry, 0);
    assert.match(inspect(idle).outputText, /idle.*35 failed before starting/);
    assert.equal(simulateInference({ ...quiet, outage: false }).stats.completed, 60);
    const busy = simulateInference(plan);
    checkAccounting(busy);
    assert.equal(busy.stats.lost, 4);
    assert.equal(busy.stats.noWorker, 149);
    assert.equal(busy.stats.failed, 153);
    assert.match(inspect(busy).outputText, /4 lost.*149 failed before starting/);
    const absent = simulateInference({ ...quiet, replicas: 0 });
    assert.equal(absent.stats.noWorker, 60);
    assert.equal(inspect(absent).status, 'skipped');
    const tooSmall = simulateInference({ ...quiet, memoryGiB: 1 });
    assert.equal(tooSmall.stats.noMemory, 60);
    assert.equal(inspect(tooSmall).status, 'skipped');
    const hybrid = simulateInference({ ...plan, strategy: 'hybrid' });
    assert.equal(hybrid.stats.noWorker, 0);
    assert.equal(inspect(hybrid).retry, hybrid.stats.interrupted);
    assert.equal(inspect(hybrid).status, 'complete');
});

test('displayed counts match en-US grouping, including precision boundaries', () => {
    const expected = new Intl.NumberFormat('en-US');
    for (let n = 0; n <= 120_000; n += 17) assert.equal(fmt(n), expected.format(n));
    for (const n of [0, -0, 999, 1000, 7916, -12_345, 10 ** 6, 2_000_000_000,
        Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, 1e21, 1.23456, -0.0001]) {
        assert.equal(fmt(n), expected.format(n));
    }
});

test('break-even counts separate free workers from a small positive price', () => {
    const free = simulateInference({ workerUsdHour: -0, strategy: 'self' });
    assert.equal(free.config.workerUsdHour, 0);
    assert.equal(free.costs.localUsd, 0);
    assert.equal(free.costs.breakEvenRequests, 0);
    assert.equal(free.costs.breakEvenRps, 0);
    const low = simulateInference({ workerUsdHour: 0.01, replicas: 1, inputUsdMillion: 100 });
    assert.equal(low.costs.breakEvenRequests, 1);
    assert.ok(low.costs.breakEvenRps > 0 && low.costs.breakEvenRps < 0.001);
    close(low.costs.breakEvenRps, 0.00025 / 0.102656 / 60);
    const same = simulateInference({ replicas: 1, workerUsdHour: 0.04,
        context: 1000, inputUsdMillion: 1, outputUsdMillion: 0 });
    assert.equal(same.costs.breakEvenRequests, 1);
    close(same.costs.breakEvenRps, 1 / 60);
});
