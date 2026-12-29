// A discrete-event queue with a finite observation window. All rates and costs
// are fictional scenario inputs. No request is sent to an inference provider.
import { seedGenerator, dollars } from './lab-ui.js';
import { numberField, choiceField, toggleField, seedField, settings, runKey } from './inference-fields.js';

const HORIZON = 90000, DEMAND = 60000, DOWN = 25000, UP = 45000;
const POLICIES = ['hosted', 'self', 'hybrid'];
const UNITS_PER_USD = 100000000;

export const inferenceDefaults = Object.freeze({
    seed: 42, strategy: 'hybrid', rps: 2, burst: 3, context: 1024, output: 64,
    concurrency: 8, batch: 4, modelB: 8, memoryGiB: 16, replicas: 3,
    outage: true, recover: true, workerUsdHour: 1.2, inputUsdMillion: 1.2,
    outputUsdMillion: 4, targetMs: 5000, budgetUsd: 0.2
});

export const inferenceFields = Object.freeze({
    seed: seedField,
    strategy: choiceField('Routing', POLICIES, 'Use a hosted service, your own workers or hosted overflow.'),
    rps: numberField('Base requests per second', 0, 20, 'Arrivals stop at 60 s. Observe the queue to 90 s.'),
    burst: numberField('Demand multiplier', 1, 6, 'Multiply arrivals between 20 and 40 s.'),
    context: numberField('Input tokens per request', 1, 32768, 'Longer prompts increase processing time and cache size.'),
    output: numberField('Output tokens per request', 1, 2048, 'Each completed request generates this many tokens.'),
    concurrency: numberField('Slots per worker', 1, 32, 'Reserve this many cache slots. Hybrid sends overflow to hosted.'),
    batch: numberField('Maximum batch size', 1, 32, 'One batch at a time per local worker, limited by available slots.'),
    modelB: choiceField('Model size (billion parameters)', [3, 8, 13, 32, 70], 'Illustrative 4-bit model families.'),
    memoryGiB: numberField('Memory per worker (GiB)', 1, 256, 'Each worker needs a complete model and cache.'),
    replicas: numberField('Local workers', 0, 8, 'Each worker reserves a separate copy. No pooling or sharding.'),
    outage: toggleField('Take worker 1 offline', 'Interrupt the first local worker at 25 s.'),
    recover: toggleField('Restore worker 1', 'If offline, the worker returns at 45 s.'),
    workerUsdHour: numberField('Worker cost (USD/hour)', 0, 100, 'Reserved for the entire 90 s, even while down.', 0.01),
    inputUsdMillion: numberField('Hosted input (USD/million)', 0, 100, 'Sample prompt price per million tokens.', 0.01),
    outputUsdMillion: numberField('Hosted output (USD/million)', 0, 100, 'Sample generation price per million tokens.', 0.01),
    targetMs: numberField('Latency target (ms)', 100, 120000, 'Maximum p95 across completed requests.'),
    budgetUsd: numberField('Run budget (USD)', 0, 100, 'Test projected spend against this limit after the run.', 0.01)
});

function capacityFor(c) {
    const layers = { 3: 24, 8: 32, 13: 40, 32: 64, 70: 80 }[c.modelB];
    const kvHeads = 8, headDim = 128;
    const weightsGiB = c.modelB * 1e9 * 4 / 8 * 1.12 / (2 ** 30);
    const kvGiB = 2 * layers * kvHeads * headDim * 2 * (c.context + c.output) * c.concurrency / (2 ** 30);
    const runtimeGiB = 2;
    const requiredGiB = weightsGiB + kvGiB + runtimeGiB;
    const headroomGiB = c.memoryGiB - requiredGiB;
    return {
        layers, kvHeads, headDim, weightsGiB, kvGiB, runtimeGiB, requiredGiB, headroomGiB,
        fits: headroomGiB >= 0, batchLimit: Math.min(c.batch, c.concurrency)
    };
}

// Exactly one arrival in each stratum. The same seeded work and arrival times
// reach every policy. Routing and retries never consume more random draws.
function workload(c) {
    const random = seedGenerator(c.seed);
    const jobs = [];
    for (let start = 0; start < DEMAND; start += 1000) {
        const count = c.rps * (start >= 20000 && start < 40000 ? c.burst : 1);
        for (let i = 0; i < count; i++) {
            jobs.push({
                id: jobs.length + 1, arrivalMs: start + Math.floor((i + random()) * 1000 / count),
                effort: 0.9 + 0.2 * random(), startedMs: null, firstTokenMs: null, finishedMs: null,
                route: 'local', state: 'queued', reason: 'waiting', worker: null, batchSize: null,
                rerouted: false, interrupted: false, reroutedAtMs: null, initialStartMs: null
            });
        }
    }
    return jobs;
}

function duration(c, size, effort, hosted) {
    const factor = c.modelB / 8;
    const overhead = hosted ? 120 : 20;
    const prefill = 1000 * c.context / (hosted ? 5000 : 4000) * (1 + 0.42 * (size - 1));
    const token = 1000 / (hosted ? 95 : 80) * (1 + 0.16 * (size - 1));
    const cost = count => Math.ceil(overhead + effort * factor * (prefill + count * token));
    return { first: cost(1), total: cost(c.output) };
}

function fail(job, time, reason) {
    job.state = 'failed';
    job.reason = reason;
    job.finishedMs = time;
    job.firstTokenMs = null;
}

function host(job, time, c, reason) {
    const elapsed = duration(c, 1, job.effort, true);
    const willComplete = time + elapsed.total <= HORIZON;
    job.initialStartMs ??= time;
    Object.assign(job, {
        startedMs: time, route: 'hosted', worker: null, batchSize: 1,
        rerouted: c.strategy === 'hybrid', reroutedAtMs: c.strategy === 'hybrid' ? time : null,
        state: willComplete ? 'completed' : 'running', reason,
        firstTokenMs: time + elapsed.first <= HORIZON ? time + elapsed.first : null,
        finishedMs: willComplete ? time + elapsed.total : null
    });
}

function dispatch(worker, queue, c, capacity, now) {
    const jobs = queue.splice(0, capacity.batchLimit);
    const elapsed = duration(c, jobs.length, Math.max(...jobs.map(job => job.effort)), false);
    for (const job of jobs) {
        Object.assign(job, {
            state: 'running', worker: worker.id, reason: 'local-batch', batchSize: jobs.length,
            startedMs: now, initialStartMs: now,
            firstTokenMs: now + elapsed.first <= HORIZON ? now + elapsed.first : null
        });
    }
    worker.jobs = jobs;
    worker.due = now + elapsed.total;
    const interruption = worker.id === 1 && now < DOWN && c.outage ? DOWN : Infinity;
    worker.busyMs += Math.min(HORIZON, worker.due, interruption) - now;
}

function schedule(c, capacity, jobs) {
    const local = c.strategy !== 'hosted';
    const workers = Array.from({ length: local && capacity.fits ? c.replicas : 0 }, (_, index) => ({
        id: index + 1, due: Infinity, online: true, jobs: [], busyMs: 0
    }));
    const outage = c.outage && workers.length > 0;
    let down = outage ? DOWN : Infinity, up = outage && c.recover ? UP : Infinity;
    let pointer = 0, peakQueue = 0, peakQueueMs = 0;
    const queue = [];
    const events = [{ second: 0, kind: 'start', message: 'Demand begins.' },
        { second: 20, kind: 'burst', message: 'Demand multiplier applies.' },
        { second: 40, kind: 'baseline', message: 'Base request rate resumes.' },
        { second: 60, kind: 'drain', message: 'No new arrivals. Waiting requests can still finish.' },
        { second: 90, kind: 'stop', message: 'Observation ends. Unfinished work stays in flight.' }];
    if (local && !workers.length) events.push({
        second: 0, kind: 'unavailable',
        message: c.replicas ? 'The model and cache exceed memory on each worker.' : 'No local workers are provisioned.'
    });
    // Tie order: completion, outage or restoration, arrivals, then FIFO dispatch.
    for (;;) {
        let now = Math.min(jobs[pointer]?.arrivalMs ?? Infinity, down, up);
        for (const worker of workers) now = Math.min(now, worker.due);
        if (now > HORIZON) break;
        for (const worker of workers) {
            if (worker.due !== now) continue;
            for (const job of worker.jobs) {
                job.finishedMs = now;
                job.state = 'completed';
            }
            worker.jobs = [];
            worker.due = Infinity;
        }
        if (now === down) {
            const worker = workers[0];
            worker.online = false;
            events.push({ second: now / 1000, kind: 'outage',
                message: 'Worker 1 stopped with ' + worker.jobs.length + ' active requests.' });
            for (const job of worker.jobs) {
                job.interrupted = true;
                if (c.strategy === 'hybrid') host(job, now, c, 'retry');
                else fail(job, now, 'worker-offline');
            }
            worker.jobs = [];
            worker.due = down = Infinity;
        }
        if (now === up) {
            workers[0].online = true;
            events.push({ second: now / 1000, kind: 'restore', message: 'Worker 1 can take a new batch.' });
            up = Infinity;
        }
        let online = 0, room = 0;
        for (const worker of workers) {
            if (!worker.online) continue;
            online++;
            room += c.concurrency - worker.jobs.length;
        }
        const permanent = !online && up === Infinity;
        const unavailable = !capacity.fits && c.replicas ? 'no-memory' : 'no-worker';
        // On a loss of slots keep older queued requests local and route the excess.
        if (c.strategy === 'hybrid') {
            if (queue.length > room) {
                for (const job of queue.splice(room)) host(job, now, c, 'overflow');
            }
        } else if (permanent) {
            for (const job of queue.splice(0)) fail(job, now, unavailable);
        }
        while (jobs[pointer]?.arrivalMs === now) {
            const job = jobs[pointer++];
            if (!local) host(job, now, c, 'hosted');
            else if (c.strategy === 'hybrid' && queue.length >= room) {
                host(job, now, c, permanent ? unavailable : 'overflow');
            } else if (permanent) fail(job, now, unavailable);
            else queue.push(job);
        }
        for (const worker of workers) {
            if (worker.online && queue.length && !worker.jobs.length) dispatch(worker, queue, c, capacity, now);
        }
        if (queue.length > peakQueue) {
            peakQueue = queue.length;
            peakQueueMs = now;
        }
    }
    const available = HORIZON * workers.length - (outage ? (c.recover ? UP : HORIZON) - DOWN : 0);
    const busy = workers.reduce((sum, worker) => sum + worker.busyMs, 0);
    events.sort((a, b) => a.second - b.second);
    return { peakQueue, peakQueueMs, utilization: available ? busy / available : null,
        events, workers: workers.length, outage };
}

function snapshots(c, jobs, simulation) {
    return Array.from({ length: HORIZON / 1000 + 1 }, (_, second) => {
        const ms = second * 1000;
        const offline = simulation.outage && ms >= DOWN && (!c.recover || ms < UP);
        let arrivals = 0, completed = 0, failed = 0, queued = 0, rerouted = 0, lost = 0;
        let noWorker = 0, noMemory = 0;
        for (const job of jobs) {
            if (job.arrivalMs > ms) break;
            arrivals++;
            if (job.reroutedAtMs !== null && job.reroutedAtMs <= ms) rerouted++;
            if (job.finishedMs !== null && job.finishedMs <= ms) {
                if (job.state === 'completed') completed++;
                else {
                    failed++;
                    // Lost is the subset of interrupted attempts that never retry.
                    if (job.interrupted) lost++;
                    else if (job.reason === 'no-worker') noWorker++;
                    else if (job.reason === 'no-memory') noMemory++;
                }
            } else if (job.initialStartMs === null || job.initialStartMs > ms) queued++;
        }
        const inFlight = arrivals - completed - failed;
        return { second, arrivals, completed, failed, inFlight, queued, running: inFlight - queued,
            online: simulation.workers - Number(offline), rerouted, lost, noWorker, noMemory };
    });
}

function costFor(c, jobs, capacity) {
    // Prices are supplied to cents. One integer unit is USD 0.00000001.
    const unit = c.context * Math.round(c.inputUsdMillion * 100) + c.output * Math.round(c.outputUsdMillion * 100);
    const reserved = c.replicas * Math.round(c.workerUsdHour * 100) * 25000; // 90 seconds per worker.
    const local = c.strategy === 'hosted' ? 0 : reserved;
    const hosted = unit * jobs.filter(job => job.route === 'hosted').length;
    const comparable = c.replicas && capacity.fits && unit;
    return {
        localUsd: local / UNITS_PER_USD, hostedUsd: hosted / UNITS_PER_USD,
        totalUsd: (local + hosted) / UNITS_PER_USD, perHostedRequestUsd: unit / UNITS_PER_USD,
        withinBudget: local + hosted <= Math.round(c.budgetUsd * UNITS_PER_USD),
        breakEvenRequests: comparable ? Math.ceil(reserved / unit) : null,
        breakEvenRps: comparable ? reserved / unit / (DEMAND / 1000) : null
    };
}

function percentiles(jobs, field) {
    if (!jobs.length) return [null, null];
    const values = jobs.map(job => job[field]).sort((a, b) => a - b);
    return [50, 95].map(rank => values[Math.ceil(rank * values.length / 100) - 1]);
}

export function simulateInference(overrides = {}) {
    const config = settings(inferenceFields, inferenceDefaults, overrides);
    const capacity = capacityFor(config);
    const jobs = workload(config);
    const simulation = schedule(config, capacity, jobs);
    const timeline = snapshots(config, jobs, simulation);
    const costs = costFor(config, jobs, capacity);
    // Project each public request once. Keep the internal effort draw out of exports.
    const requests = jobs.map(job => ({
        id: job.id, arrivalMs: job.arrivalMs, startedMs: job.startedMs, firstTokenMs: job.firstTokenMs,
        finishedMs: job.finishedMs, route: job.route, state: job.state, reason: job.reason,
        worker: job.worker, batchSize: job.batchSize, rerouted: job.rerouted, interrupted: job.interrupted,
        reroutedAtMs: job.reroutedAtMs, initialStartMs: job.initialStartMs,
        ttftMs: job.firstTokenMs === null ? null : job.firstTokenMs - job.arrivalMs,
        latencyMs: job.state === 'completed' ? job.finishedMs - job.arrivalMs : null
    }));
    const delivered = requests.filter(job => job.state === 'completed');
    const { arrivals, completed, failed, inFlight, queued, running, rerouted, lost, noWorker, noMemory } = timeline.at(-1);
    if (arrivals !== requests.length || completed !== delivered.length ||
        failed !== lost + noWorker + noMemory ||
        requests.filter(job => job.state === 'failed').length !== failed ||
        requests.filter(job => job.state === 'queued').length !== queued ||
        requests.filter(job => job.state === 'running').length !== running) {
        throw new Error('Request accounting failed.');
    }
    const [ttftP50Ms, ttftP95Ms] = percentiles(delivered, 'ttftMs');
    const [p50Ms, p95Ms] = percentiles(delivered, 'latencyMs');
    const localCompleted = delivered.filter(job => job.route === 'local').length;
    const within = delivered.filter(job => job.latencyMs <= config.targetMs).length;
    const stats = {
        arrivals, completed, failed, inFlight, queued, running, localCompleted,
        hostedCompleted: completed - localCompleted, rerouted, lost, noWorker, noMemory,
        interrupted: requests.filter(job => job.interrupted).length,
        peakQueue: simulation.peakQueue, peakQueueMs: simulation.peakQueueMs,
        utilization: simulation.utilization, completion: arrivals ? completed / arrivals : null,
        withinTarget: arrivals ? within / arrivals : null,
        throughput: completed * 1000 / HORIZON, outputTokensPerSecond: completed * config.output * 1000 / HORIZON,
        ttftP50Ms, ttftP95Ms, p50Ms, p95Ms,
        costUsd: costs.totalUsd, costPerSuccess: completed ? costs.totalUsd / completed : null
    };
    const reasons = [];
    if (!arrivals) reasons.push('No requests arrived to test the target.');
    if (failed) reasons.push(failed + (failed === 1 ? ' request failed.' : ' requests failed.'));
    if (inFlight) reasons.push(inFlight + (inFlight === 1 ? ' request' : ' requests') + ' remained unfinished at 90 seconds.');
    if (p95Ms !== null && p95Ms > config.targetMs) reasons.push('Completed p95 exceeded the latency target.');
    if (!costs.withinBudget) reasons.push('Projected spend exceeded the run budget.');
    const status = !arrivals ? 'no-demand' : reasons.length ? 'missed' : 'met';
    return { schema: 'inference/1', config, status, reasons, stats, capacity, costs, timeline, requests,
        events: simulation.events };
}

export function compareInference(overrides = {}) {
    const config = settings(inferenceFields, inferenceDefaults, overrides);
    return POLICIES.map(strategy => simulateInference({ ...config, strategy }));
}

export function memoryAmount(value, headroom) {
    // At the boundary, increase precision until the sign of the gap is clear.
    const gap = Math.abs(headroom);
    const digits = gap > 0 && gap < 0.01 ? Math.min(10, 1 - Math.floor(Math.log10(gap))) : 2;
    return value.toFixed(digits);
}

export function inferenceTrace(result) {
    const { config: c, stats: s, capacity: m, costs, status } = result;
    const local = c.strategy !== 'hosted';
    const outage = result.events.some(e => e.kind === 'outage');
    const outageFailed = outage && s.lost + s.noWorker > 0;
    const run = {
        id: runKey('inference', inferenceFields, c), lab: 'inference',
        origin: 'Fictional workload and prices', mode: 'Local queue simulation', version: 1
    };
    return [run, [
        {
            id: 'demand', name: 'Generate arrivals', input: 'workload', output: 'arrivals', sources: ['traffic.v1'],
            reason: s.arrivals ? 'seeded-burst' : 'no-demand',
            description: 'Generate the same scheduled requests for each routing policy.',
            inputText: c.rps + ' requests per second, multiplied by ' + c.burst + ' from 20 to 40 seconds.',
            outputText: s.arrivals + ' arrivals in 60 seconds.',
            assumption: 'Arrival times and work vary with the seed. Token counts stay fixed.',
            failure: 'Leave latency undefined when no requests complete.'
        },
        {
            id: 'memory', parent: 'demand', name: 'Check memory', input: 'model', output: 'worker-fit',
            sources: ['memory.v1'], reason: !local ? 'hosted-only' : !c.replicas ? 'no-workers' :
                m.fits ? 'model-fits' : 'insufficient-memory',
            status: !local ? 'skipped' : m.fits && c.replicas ? 'complete' : 'blocked',
            description: 'Reserve one full model per worker with a cache for every slot.',
            inputText: c.modelB + ' billion parameters, ' + c.concurrency + ' slots.',
            outputText: memoryAmount(m.requiredGiB, m.headroomGiB) + ' GiB required per local worker.',
            assumption: '4-bit weights with 12% overhead, 16-bit cache entries and 2 GiB runtime space.',
            failure: 'Block local work. Hybrid can route to the hosted service.'
        },
        {
            id: 'queue', parent: 'memory', name: 'Dispatch work', input: 'arrivals', output: 'jobs',
            sources: ['service.v1'], reason: c.strategy, status: s.inFlight ? 'review' : 'complete',
            description: 'Dispatch batches in arrival order and observe unfinished jobs through second 90.',
            inputText: 'Policy ' + c.strategy + ', at most ' + m.batchLimit + ' requests per local batch.',
            outputText: 'Peak queue ' + s.peakQueue + '. Routed to hosted by hybrid ' + s.rerouted + '.',
            assumption: 'Hosted requests have no simulated capacity limit.',
            failure: 'Leave unfinished work in flight at the observation boundary.'
        },
        {
            id: 'outage', parent: 'queue', name: 'Handle a loss', input: 'jobs', output: 'outcomes',
            sources: ['failure.v1'], reason: !outage ? 'no-outage' : outageFailed ? 'lost-work' :
                s.interrupted ? 'retried' : 'no-interruption',
            status: !outage ? 'skipped' : outageFailed ? 'failed' : 'complete',
            retry: s.interrupted - s.lost,
            description: 'Stop the first local worker at 25 seconds when the outage is enabled.',
            outputText: !outage ? 'No local outage on this route.' :
                (s.interrupted ? s.interrupted + ' interrupted. ' + s.lost + ' lost. ' +
                    (s.interrupted - s.lost) + ' retried.' : 'Worker 1 was idle when it stopped.') +
                (s.noWorker ? ' ' + s.noWorker + ' failed before starting because no worker remained.' : ''),
            assumption: 'Hybrid retries interrupted work from the beginning.',
            failure: 'A failed attempt never creates another arrival.'
        },
        {
            id: 'account', parent: 'outage', name: 'Test the plan', input: 'outcomes', output: 'verdict',
            sources: ['pricing.v1', 'service.v1'], reason: status, status: status === 'met' ? 'complete' : 'review',
            description: 'Require complete delivery, a p95 within target and spend within budget.',
            outputText: s.completed + ' completed, ' + s.failed + ' failed, ' + s.inFlight + ' in flight. ' +
                'Illustrative spend $' + dollars(costs.totalUsd) + '.',
            assumption: 'Local reservations cover all 90 seconds. Hosted prices apply at admission.',
            failure: 'Inspect a different recovery plan on the same arrivals.'
        }
    ]];
}
