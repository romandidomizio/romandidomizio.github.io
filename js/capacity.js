import { byId, el, fmt, download, labStep } from './lab-ui.js';
import { enableLabHeader } from './history.js';
import { copyLink } from './copy.js';
import { controls, seekResult } from './control-fields.js';
import { hardwareDefaults, hardwareFields, estimateHardware } from './hardware-engine.js';

const gib = n => (n > 0 && n < 0.01 ? 'less than 0.01' : n.toLocaleString('en-US',
    { minimumFractionDigits: 2, maximumFractionDigits: 2 })) + ' GiB';
const bytes = amount => fmt(amount * 2 ** 30) + ' bytes';
const label = { vram: 'GPU memory', unified: 'unified memory', ram: 'CPU RAM' };
const form = byId('configure');
const outcome = byId('outcome');
let result, dirty = false;

function clearErrors() {
    byId('field-error')?.remove();
    for (const input of form.querySelectorAll('[aria-invalid]')) {
        input.removeAttribute('aria-invalid');
        input.setAttribute('aria-describedby', input.id + '-note');
    }
}

function edit() {
    dirty = true;
    byId('settings-status').textContent = 'Settings changed. Calculate fit to update the result.';
    outcome.textContent = 'Previous example. Calculate fit to apply your edits.';
    byId('breakdown').hidden = true;
    clearErrors();
}
const groups = [
    controls(hardwareFields, [['Workload', ['context', 'concurrency']]], edit, byId('workload')),
    controls(hardwareFields, [
        ['Memory layout', ['memory', 'devices', 'replicateKv']],
        ['Budgets', ['memoryGiB', 'runtimeGiB', 'diskGiB']]
    ], edit, byId('deployment')),
    controls(hardwareFields, [
        ['Weights', ['modelB', 'weightBits', 'overheadPct']],
        ['Key/value cache', ['layers', 'kvHeads', 'headDim', 'kvBits']]
    ], edit, byId('shape'))
];
for (const option of byId('opt-memory').options) option.textContent = option.value === 'unified' ? 'Unified' : label[option.value];

function diagram({ config: c, perDevice: m }) {
    const scale = 600 / Math.max(m.availableGiB, m.requiredGiB);
    const placement = c.devices > 1 ? ' per GPU' : '';
    byId('capacity-caption').textContent =
        `${gib(m.requiredGiB)} needed${placement}. Vertical line at ${gib(m.availableGiB)} available.`;
    let offset = 0;
    const parts = byId('parts');
    parts.replaceChildren();
    for (const [id, name, n] of [
        ['weights', 'Weights', m.weightsGiB], ['cache', 'Cache', m.kvGiB], ['reserve', 'Runtime', m.runtimeGiB]
    ]) {
        const rect = byId(id);
        rect.setAttribute('x', offset * scale);
        rect.setAttribute('width', n * scale);
        offset += n;
        parts.append(el('div', { class: 'piece-' + id }, el('dt', {}, name), el('dd', {}, gib(n))));
    }
    for (const id of ['budget-under', 'budget']) {
        byId(id).setAttribute('d', `M${m.availableGiB * scale} 1V71`);
    }
}

function space(budget) {
    if (budget.headroomGiB === 0) return 'exact fit, no headroom';
    const number = Math.abs(budget.headroomGiB);
    const difference = number < 0.01 ? bytes(number) : gib(number);
    return budget.fits ? difference + ' free' : 'short by ' + difference;
}

function showBoundary({ memoryTokenLimit: n, config: c, perDevice: m }) {
    const max = hardwareFields.context.max;
    const threshold = n < 1 ? 'Even a single token per conversation exceeds this memory budget.' :
        n >= max ? `Even ${fmt(max)} tokens per conversation fit in memory, the largest input here.` :
            `The memory budget allows ${fmt(n)} tokens per conversation. Compare that with one more token in each.`;
    byId('threshold').textContent = threshold + ' Disk, model limits and speed are separate.';
    byId('last').hidden = byId('over').hidden = n < 1 || n >= max;
    if (n && n < max) {
        byId('last').textContent = 'Try ' + fmt(n);
        byId('over').textContent = 'Try ' + fmt(n + 1);
    }
    byId('fine').textContent = `${fmt(c.context)} tokens each. ${bytes(m.requiredGiB)} needed${c.devices > 1 ? ' per GPU' : ''}, ` +
        `${bytes(m.availableGiB)} available (${space(m)}). I compare bytes before rounding.`;
}

function describe(r) {
    const { config: c, perDevice: m, aggregate: all, disk } = r;
    const placement = c.devices === 1 ? label[c.memory] :
        `${c.devices} GPUs, ${c.replicateKv ? 'full cache on each' : 'even cache split'}`;
    byId('given').textContent = `${fmt(c.modelB)}B parameters at ${c.weightBits} bits · ${fmt(c.concurrency)} ${c.concurrency === 1 ? 'conversation' : 'conversations'} × ${fmt(c.context)} tokens · ${placement}.`;
    const complete = r.fits ? 'Fits on paper' : !disk.fits && !m.fits ? 'Memory and disk fall short' :
        m.fits ? 'Disk falls short' : 'Memory falls short';
    const memory = `With ${gib(m.availableGiB)} available${c.devices > 1 ? ' per GPU' : ''}, ${m.headroomGiB === 0 ?
        'there’s no room left' : m.fits ? 'that leaves ' + space(m) : 'you’re ' + space(m)}.`;
    const storage = `Disk needs ${gib(disk.requiredGiB)} of ${gib(disk.availableGiB)} (${space(disk)}).`;
    outcome.replaceChildren(el('strong', { class: r.fits ? 'lab-ok' : 'lab-warn' }, complete),
        el('p', {}, memory + ' ' + storage));
    diagram(r);
    showBoundary(r);
    byId('calculation').replaceChildren(
        el('p', {}, `Packed weights. ${gib(r.rawWeightsGiB)} plus ${c.overheadPct}% (${gib(r.overheadGiB)}) gives ${gib(r.weightsGiB)}. ` +
            `Disk holds one copy, ${fmt(disk.requiredGB)} decimal GB.`),
        el('p', {}, `Cache. 2 × ${c.layers} layers × ${c.kvHeads} heads × ${c.headDim} values × ${c.kvBits / 8} bytes gives ` +
            `${fmt(r.kvBytesPerToken)} bytes per token. Across ${fmt(c.context)} tokens × ${c.concurrency} conversations that’s ${gib(r.kvGiB)} before any copies.`),
        el('p', {}, `Total memory. ${gib(all.weightsGiB)} of weights + ${gib(all.kvGiB)} of cache + ${gib(all.runtimeGiB)} reserved ` +
            `across ${c.devices === 1 ? 'one pool' : c.devices + ' GPUs'} needs ${gib(all.requiredGiB)}. Displayed amounts are rounded.`));
}

function apply(config, focus) {
    result = estimateHardware(config);
    clearErrors();
    for (const group of groups) group.fill(result.config);
    dirty = false;
    byId('settings-status').textContent = '';
    describe(result);
    byId('breakdown').hidden = false;
    if (focus) seekResult(focus);
}

function invalid(error) {
    const reason = byId('settings-status');
    reason.textContent = error.message;
    const input = form.querySelector('input:invalid, select:invalid') ||
        byId('opt-' + (error.message.includes('key/value') ? 'kvHeads' : 'devices'));
    const details = input.closest('details');
    if (details) details.open = true;
    input.setAttribute('aria-invalid', 'true');
    input.after(el('p', { id: 'field-error', class: 'lab-warn' }, error.message));
    input.setAttribute('aria-describedby', 'field-error ' + input.id + '-note');
    input.focus({ preventScroll: true });
    input.scrollIntoView({ block: 'center', behavior: 'instant' });
}

form.addEventListener('submit', event => {
    event.preventDefault();
    try {
        const values = Object.assign({}, ...groups.map(group => group.values()));
        apply(values, outcome);
        labStep();
    } catch (e) {
        if (!(e instanceof RangeError)) throw e;
        edit();
        invalid(e);
    }
});
byId('discard').onclick = () => apply(result.config, outcome);
function preset(config) {
    for (const details of document.querySelectorAll('main details')) details.open = false;
    apply(config, outcome);
    if (config !== hardwareDefaults) labStep();
}
byId('short').onclick = () => preset({ context: 4096 });
byId('split').onclick = () => preset({ devices: 2, memoryGiB: 28 });
byId('reset').onclick = () => preset(hardwareDefaults);
function boundary(extra) {
    apply({ ...result.config, context: result.memoryTokenLimit + extra }, byId('fine'));
    labStep();
}
byId('last').onclick = () => boundary(0);
byId('over').onclick = () => boundary(1);
byId('save').onclick = () => {
    if (!dirty) download('memory-estimate.json', {
        origin: 'Independent portfolio demo · Hypothetical hardware',
        execution: 'Local calculation',
        assumptions: 'Full cache, equal weight shards, one packed disk copy. Speed and compatibility untested.',
        ...result
    });
};

apply(hardwareDefaults);
byId('default-budget').hidden = true;
byId('quick').hidden = byId('inputs').hidden = false;
enableLabHeader();
copyLink(byId('share-example'), () => 'https://romandidomizio.com/capacity.html');
byId('share-example').hidden = false;
