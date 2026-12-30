import { byId as get, download, el, fmt, rate, table, dollars, labStep } from './lab-ui.js';
import { copyLink } from './copy.js';
import { enableLabHeader, followSections, presetHistory } from './history.js';
import { inspector } from './run-inspector.js';
import { controls, resetDetails, seekResult, showInputError, readResult } from './control-fields.js';
import { inferenceDefaults, inferenceFields, compareInference, inferenceTrace, memoryAmount } from './inference-engine.js';

const names = { self: 'Self-hosted', hybrid: 'Hybrid', hosted: 'Hosted' };
const units = (n, unit = ' ms') => n == null ? '–' : fmt(n) + unit;
const statusText = { 'no-demand': 'No demand', met: 'Target met', missed: 'Target missed' };
const trace = inspector();
const total = get('inference-result');
const seek = get('seek');
const request = get('job');
let current, plans, dirty = false, cursor, example;
const groups = [
    ['Traffic and demand', ['seed', 'rps', 'burst', 'context', 'output']],
    ['Each worker', ['concurrency', 'batch', 'modelB', 'memoryGiB']],
    ['Provisioning', ['replicas', 'outage', 'recover']],
    ['Cost and service goals', ['workerUsdHour', 'inputUsdMillion', 'outputUsdMillion', 'targetMs', 'budgetUsd']]
];
const settings = controls(inferenceFields, groups, () => {
    dirty = true;
    get('settings-status').textContent = get('pending-settings').textContent = 'Unapplied changes. The charts still show the last run.';
});
const replacePreset = presetHistory(fromURL);
function fromURL() {
    const values = { ...inferenceDefaults, strategy: 'self' };
    const params = new URLSearchParams(location.search);
    const int = (key, n, max) => {
        const param = params.get(key);
        return params.getAll(key).length === 1 && /^\d{1,6}$/.test(param) && Number(param) <= max ? Number(param) : n;
    };
    values.seed = int('seed', 42, 999999);
    values.replicas = int('replicas', 3, 8);
    if (params.getAll('strategy').length === 1 && Object.hasOwn(names, params.get('strategy'))) values.strategy = params.get('strategy');
    seek.value = 30;
    run(values);
}

function svg(tag, attrs, content = '') {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, val] of Object.entries(attrs)) node.setAttribute(key, val);
    node.textContent = content;
    return node;
}
const x = s => 43 + 3.8 * s;
function drawQueue() {
    const { stats: s, timeline, config: c, events } = current;
    const max = Math.max(1, ...plans.map(p => p.stats.peakQueue));
    const y = queue => 132 - queue / max * 108;
    const rule = (x1, y1, x2, y2, cls) => svg('line', { x1, y1, x2, y2, class: cls });
    const title = 'Waiting requests by simulated second';
    const description = `${names[c.strategy]} · Peak backlog ${fmt(s.peakQueue)} requests. Axis spans zero to ${fmt(max)}. Use the slider for individual counts.`;
    cursor = rule(43, 15, 43, 132, 'queue-cursor');
    const line = svg('polyline', { points: timeline.map(t => x(t.second) + ',' + y(t.queued)).join(' '), class: 'queue-line' });
    const span = events.some(e => e.kind === 'outage') ? [svg('rect', {
        x: x(25), y: 15, width: x(c.recover ? 45 : 90) - x(25), height: 117, class: 'queue-outage' })] : [];
    const ticks = [0, 15, 30, 45, 60, 75, 90];
    get('queue-chart').replaceChildren(svg('title', { id: 'plot-title' }, title),
        svg('desc', { id: 'plot-desc' }, description), ...span, ...[0, max].flatMap(value => [
            rule(43, y(value), x(90), y(value), 'queue-rule'),
            svg('text', { x: 37, y: y(value) + 4, 'text-anchor': 'end' }, value)
        ]), ...ticks.map(s => svg('text', { x: x(s), y: 153, 'text-anchor': 'middle' }, s)), line, cursor);
    get('plot-note').textContent = `Waiting requests, sampled each second. All three plans use the same 0–${fmt(max)} scale in this run. ` +
        (span.length ? 'Shaded band · Worker 1 offline from 25 s ' + (c.recover ? 'to 45 s.' : 'through 90 s.') :
            'No active local outage on this route.');
    get('queue-context').textContent = `${names[c.strategy]} · Peak of ${fmt(s.peakQueue)} waiting requests` +
        (s.peakQueue ? ` at ${(s.peakQueueMs / 1000).toFixed(3)} s. A peak can fall between chart samples.` : '.');
    const titles = { start: 'Start', unavailable: 'Local unavailable', burst: 'Surge', outage: 'Outage',
        baseline: 'Base rate', restore: 'Restore', drain: 'Drain', stop: 'End' };
    const times = new Set(events.map(e => e.second));
    get('events').replaceChildren(...[...times].map(second => {
        const labels = events.filter(e => e.second === second).map(e => titles[e.kind]);
        const button = el('button', { type: 'button', 'data-second': second }, second + ' s · ' + labels.join(' · '));
        button.addEventListener('click', () => { seek.value = second; inspectPoint(); });
        return button;
    }));
    point();
}
function point() {
    const t = current.timeline[seek.valueAsNumber];
    const message = current.events.filter(e => e.second === t.second).map(e => e.message).join(' ');
    cursor.setAttribute('x1', x(t.second));
    cursor.setAttribute('x2', x(t.second));
    seek.setAttribute('aria-valuetext', t.second + ' seconds, ' + t.queued + ' waiting');
    for (const b of get('events').children) {
        b.setAttribute('aria-pressed', String(Number(b.dataset.second) === t.second));
    }
    get('queue-info').replaceChildren(
        el('p', { class: 'lab-label' }, `${t.second} s · ${t.online} local worker${t.online === 1 ? '' : 's'} online · ${fmt(t.queued)} waiting`),
        el('p', {}, `${fmt(t.arrivals)} arrivals = ${fmt(t.completed)} done + ${fmt(t.failed)} failed + ${fmt(t.inFlight)} in flight (${fmt(t.running)} running, ${fmt(t.queued)} queued).`),
        el('p', { class: 'lab-muted' }, `${fmt(t.rerouted)} rerouted · ${fmt(t.lost)} interrupted and lost. ` +
            (t.noWorker ? `${fmt(t.noWorker)} failed without a worker. ` : '') +
            (t.noMemory ? `${fmt(t.noMemory)} failed for lack of memory. ` : '') + message));
}
function inspectPoint() {
    point();
    readResult(get('queue-info'));
}
function inspectRequest() {
    describeRequest();
    readResult(get('job-info'));
}
function describeRequest() {
    const r = current.requests[request.valueAsNumber - 1];
    get('job-info').textContent = !current.requests.length ? 'No arrivals for this run.' :
        !r ? 'Pick a whole request number from 1 to ' + current.requests.length + '.' :
        `Request ${r.id} · ${r.state}. Arrived at ${units(r.arrivalMs)}. ` +
        (r.interrupted ? `Local work started at ${units(r.initialStartMs)} and stopped at 25,000 ms. ` : '') +
        (r.rerouted ? `Sent to hosted inference at ${units(r.reroutedAtMs)}. ` : '') +
        (r.state === 'completed' ? `First token at ${units(r.firstTokenMs)}. Finished at ${units(r.finishedMs)}. Total latency ${units(r.latencyMs)}.` :
            r.state === 'failed' ? 'Failure · ' + r.reason.replaceAll('-', ' ') + '.' : 'Still in flight at 90 seconds.');
}

function breakEven(cost) {
    const n = cost.breakEvenRequests;
    if (n == null) return 'No comparable break-even volume with these prices or this capacity.';
    const price = '$' + cost.perHostedRequestUsd.toFixed(8);
    if (n === 0) return `Both options cost $0.00 at zero requests. With free workers, only the hosted cost rises, by ${price} per request.`;
    const rate = cost.breakEvenRps < 0.001 ? 'less than 0.001' : 'about ' + cost.breakEvenRps.toFixed(3);
    const volume = n === 1 ? '1 hosted request costs' : fmt(n) + ' hosted requests cost';
    return `At ${price} per request, ${volume} at least the $${dollars(cost.localUsd)} local reservation. ` +
        `One fewer costs less. The prices cross at ${rate} requests/s over 60 seconds.`;
}

function comparison() {
    const heading = ['Metric', 'Hosted', 'Local', 'Hybrid'];
    const row = (key, read) => [key, ...plans.map(r => read(r.stats, r.costs, r))];
    const average = n => n === null ? '–' : n.toFixed(3);
    get('metrics').replaceChildren(table('Projected outcomes · Seed ' + current.config.seed, heading, [
        row('Goal', (s, c, r) => statusText[r.status]),
        row('Completed', s => fmt(s.completed) + '/' + fmt(s.arrivals)),
        row('Failed', s => fmt(s.failed)), row('In flight', s => fmt(s.inFlight)),
        row('Peak queue', s => fmt(s.peakQueue)), row('Completion rate', s => rate(s.completion)),
        row('First token p50', s => units(s.ttftP50Ms)), row('First token p95', s => units(s.ttftP95Ms)),
        row('End to end p50', s => units(s.p50Ms)), row('End to end p95', s => units(s.p95Ms)),
        row('Interrupted', s => fmt(s.interrupted)), row('Interrupted and lost', s => fmt(s.lost)),
        row('Failed · no worker', s => fmt(s.noWorker)), row('Failed · memory', s => fmt(s.noMemory)),
        row('Rerouted', s => fmt(s.rerouted)),
        row('USD per run', (s, c) => dollars(c.totalUsd)),
        row('USD per success', s => s.costPerSuccess == null ? '–' : dollars(s.costPerSuccess))
    ]));
    const local = plans[1], c = local.capacity, cost = local.costs;
    get('capacity').replaceChildren(
        el('p', {}, `One worker needs ${c.weightsGiB.toFixed(2)} GiB of weights + ${c.kvGiB.toFixed(2)} GiB of cache + ${c.runtimeGiB} GiB of runtime space. Total ${memoryAmount(c.requiredGiB, c.headroomGiB)} GiB. ${memoryAmount(Math.abs(c.headroomGiB), c.headroomGiB)} GiB ${c.fits ? 'left over.' : 'short. Local inference is unavailable.'}`),
        el('p', {}, breakEven(cost)),
        el('p', { class: 'lab-muted' }, 'This price comparison assumes the work can finish. It ignores labor, storage, transfer charges and outage penalties.'),
        table('Throughput over 90 simulated seconds', heading, [
            row('Completed requests/s', s => average(s.throughput)),
            row('Output tokens/s', s => average(s.outputTokensPerSecond)),
            row('Local utilization', s => rate(s.utilization)),
            row('Local USD', (s, c) => dollars(c.localUsd)),
            row('Hosted USD', (s, c) => dollars(c.hostedUsd))
        ]), el('p', { class: 'lab-muted' }, 'Utilization uses busy time divided by online local worker time. Idle seconds during draining count.'));
}

function draw(output) {
    current = output;
    const { stats: s, status, config: c, costs, capacity: cap } = current;
    const goal = el('span', { class: status === 'met' ? 'lab-ok' : 'lab-warn' }, statusText[status]);
    const outage = c.outage && c.replicas > 0 && cap.fits ? 'Worker 1 stops at 25 s in local plans. ' : '';
    get('objective').textContent = !s.arrivals ? 'Set a positive request rate to exercise the queue.' : outage + `Finish all ${fmt(s.arrivals)} requests, keep p95 within ${units(c.targetMs)} and spend at most $${c.budgetUsd.toFixed(2)}.`;
    const reason = current.reasons.join(' ') || 'Every request finished. The p95 and cost targets both held.';
    total.replaceChildren(el('p', { class: 'lab-lead' }, names[c.strategy] + ' · ', goal),
        el('p', {}, `${fmt(s.completed)} done · ${fmt(s.failed)} failed · ${fmt(s.inFlight)} in flight`),
        el('p', {}, `p95 · ${units(s.p95Ms)}   /   $${dollars(costs.totalUsd)} total`),
        el('p', { class: 'lab-muted' }, reason + (c.strategy === 'hybrid' ? ' ' + s.rerouted + ' routed to hosted service.' : '')));
    for (const button of document.querySelectorAll('[data-route]')) button.setAttribute('aria-pressed', String(c.strategy === button.dataset.route));
    get('outage').textContent = c.outage ? 'Prevent outage' : 'Take worker offline';
    get('recover').textContent = c.recover ? 'Keep offline' : 'Restore at 45 s';
    get('recover').disabled = !c.outage;
    get('outage').disabled = c.strategy === 'hosted' || !c.replicas || !cap.fits;
    get('recover').disabled ||= get('outage').disabled;
    const interrupted = current.requests.find(r => r.interrupted);
    example = interrupted ?? current.requests.find(r => r.state === 'failed');
    get('interesting').textContent = example && !interrupted ? 'Find a failed request' : 'Find an interrupted request';
    request.disabled = !s.arrivals;
    request.max = Math.max(1, s.arrivals);
    request.value = example?.id ?? 1;
    get('interesting').disabled = !example;
    describeRequest();
    drawQueue();
    if (!get('routes').hidden) readResult(total);
    trace(...inferenceTrace(current));
}
function run(c) {
    plans = compareInference(c);
    const result = plans.find(p => p.config.strategy === c.strategy);
    settings.fill(result.config);
    get('settings-status').textContent = get('pending-settings').textContent = '';
    dirty = false;
    draw(result);
    comparison();
}
function apply(overrides = {}) {
    try {
        const inputs = { ...current.config, ...(dirty ? settings.values() : {}), ...overrides };
        run(inputs);
        labStep();
        seekResult(total);
        return true;
    } catch (error) {
        showInputError(error);
        return false;
    }
}
for (const button of document.querySelectorAll('[data-route]')) {
    button.addEventListener('click', () => {
        if (dirty) apply({ strategy: button.dataset.route });
        else {
            const changed = current.config.strategy !== button.dataset.route;
            draw(plans.find(p => p.config.strategy === button.dataset.route));
            if (changed) labStep();
            seekResult(total);
        }
    });
}
get('interesting').addEventListener('click', () => {
    request.value = example?.id ?? 1;
    inspectRequest();
});
get('outage').addEventListener('click', () => apply({ outage: !current.config.outage }));
get('recover').addEventListener('click', () => apply({ recover: !current.config.recover }));
get('apply').addEventListener('click', () => {
    if (apply()) {
        get('configure').open = false;
        get('decision').focus({ preventScroll: true });
        get('decision').scrollIntoView({ block: 'start', behavior: 'instant' });
    }
});
get('discard').addEventListener('click', () => {
    settings.fill(current.config);
    get('settings-status').textContent = 'Reverted to the displayed settings.';
    get('pending-settings').textContent = '';
    dirty = false;
});
get('tune').addEventListener('click', () => { get('configure').open = true; });
seek.addEventListener('input', inspectPoint);
request.addEventListener('input', inspectRequest);
get('save').addEventListener('click', () => download('inference.json', {
    schema: 'inference-comparison/1', origin: 'Independent demo · Fictional rates and prices, December 2026',
    mode: 'Local queue simulation', selected: current.config.strategy, plans
}));
get('reset').addEventListener('click', () => {
    resetDetails();
    replacePreset(location.pathname);
    fromURL();
    seekResult(total);
});
enableLabHeader();
copyLink(get('share-example'), () => new URL(location.pathname, location.origin).href);
fromURL();
for (const id of ['routes', 'decisions', 'workbench', 'share-example']) get(id).hidden = false;
get('no-inference').hidden = true;
followSections('configure');
