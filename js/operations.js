import { byId as get, download, el, startTask, dataUnavailable } from './lab-ui.js';
import { copyLink } from './copy.js';
import { enableLabHeader, followSections, presetHistory } from './history.js';
import { readTransfer } from './tab-transfer.js';
import { inspector } from './run-inspector.js';
import { missions } from './lab-catalog.js';
import { exportPlan, importPlan, plan, preview, sampled, scenarioBytes } from './scenarios.js';
import { createMission, missionTrace } from './mission-engine.js';
import { names, showOutcome, showSetup } from './mission-view.js';

const inspect = inspector();
const source = get('source-select');
const count = get('step-select');
const builder = get('builder');
const next = get('advance');
let run, selected, fileToken = 0;
const labels = { start: 'First sample', votes: 'Forest cutoff (votes)', memory: 'Memory access',
    evidence: 'Location record', replicas: 'Requested workers' };
const link = preset => new URL('/operations.html?mission=' + preset, location.origin);
const defaultPlan = preset => plan(Object.hasOwn(missions, preset) ? preset : 'audit');
const replacePreset = presetHistory(fromURL);

function reveal(node, focus = false) {
    if (focus) node.focus({ preventScroll: true });
    const box = node.getBoundingClientRect();
    if (box.top < 0 || box.bottom > innerHeight) node.scrollIntoView({ behavior: 'instant', block: 'start' });
}
function describePath() {
    const mission = missions[source.value];
    const steps = count.value === 'two' ? mission.steps : mission.steps.slice(0, 1);
    get('builder-path').textContent = mission.source + ' · ' + steps.map(id => names[id]).join(' → ');
}
function populate(p) {
    const m = missions[p.preset];
    source.value = p.preset;
    count.value = p.steps.length === 2 ? 'two' : 'one';
    describePath();
    get('seed').value = p.seed;
    get('review').checked = p.review;
    get('review').disabled = p.steps.length === 1;
    get('compare').checked = p.compare;
    get('inputs').replaceChildren(...Object.entries(m.controls).map(([key, spec]) => {
        const field = Array.isArray(spec) ? el('select', {}, ...spec.map(s => el('option', { value: s }, s))) :
            el('input', { type: 'number', min: spec.min, max: spec.max, step: 1, required: true, inputmode: 'numeric' });
        field.id = 'setting-' + key;
        field.value = p.controls[key];
        const range = Array.isArray(spec) ? '' : ` · ${spec.min}–${spec.max}`;
        return el('label', {}, labels[key] + range, field);
    }));
}
function compose() {
    const preset = source.value;
    const shape = missions[preset];
    const controls = {};
    for (const key of Object.keys(shape.controls)) {
        const field = get('setting-' + key);
        controls[key] = typeof shape.example[key] === 'string' ? field.value : Number(field.value);
        if (!field.validity.valid) throw new Error('Check ' + labels[key].toLowerCase() + ' and use the range shown.');
    }
    const seed = get('seed').valueAsNumber;
    if (!get('seed').validity.valid) throw new Error('Use a whole number from 0 to 999999 for the seed.');
    return plan(preset, controls, { seed, chain: count.value === 'two', compare: get('compare').checked, review: get('review').checked });
}
const canAdvance = state => ['ready', 'gate', 'paused'].includes(state);
function draw(state) {
    const { status, events, plan: p } = state;
    const busy = status === 'running' || status === 'pausing';
    const advance = canAdvance(status);
    next.hidden = !advance;
    next.textContent = status === 'gate' ? 'Continue · ' + names[p.steps[1]] : names[p.steps[events.length]] || 'Start';
    get('run-all').hidden = status !== 'ready' || p.review || p.steps.length < 2;
    get('run-all').textContent = 'Run both steps';
    get('pause').hidden = status !== 'running' || p.steps.length === 1 || events.length > 0;
    get('cancel').hidden = !busy && !['paused','gate'].includes(status);
    get('retry').hidden = busy || advance;
    get('retry').textContent = status === 'complete' ? 'Replay' : 'Retry';
    get('fork').hidden = busy || !events.length;
    for (const [i, item] of [...get('steps').children].entries()) {
        item.textContent = names[p.steps[i]] + (events[i] ? ' · Done' : '');
        if (events.length === i && (busy || advance)) item.setAttribute('aria-current', 'step');
        else item.removeAttribute('aria-current');
    }
    const text = {
        ready: p.review ? 'You’ll inspect the evidence before the second step.' : 'Ready. A step runs only when you start it.',
        running: 'Running ' + names[p.steps[events.length]] + '…', pausing: 'Pausing after this step.',
        paused: 'Paused. Inspect the output or run the next step.',
        gate: 'Checkpoint. Continue to pass the output to step two. This does not approve any finding.',
        complete: 'Run finished. Check the outcome and limitations below.',
        failed: 'No verified output for this step. Check the connection to the site files and retry.',
        canceled: 'Run canceled. No further steps will run.'
    }[status];
    get('progress').textContent = text;
    get('load-recovery').hidden = status !== 'failed';
    get('inspector').hidden = !(events.length || status === 'failed' || status === 'canceled');
    if (!get('inspector').hidden) inspect(...missionTrace(state), busy ? () => { fileToken++; run.cancel(); } : null);
    showOutcome(state);
    const controls = get('next-step');
    controls.replaceChildren();
    if (events.length && (status === 'gate' || status === 'paused')) {
        const button = el('button', { class: 'hm-btn hm-btn-primary', type: 'button' }, next.textContent);
        button.addEventListener('click', () => start(false));
        controls.append(button);
    } else if (events.length && !busy) {
        const fork = el('button', { type: 'button' }, 'Change an input');
        fork.addEventListener('click', edit);
        controls.append(fork, el('a', { href: '#save' }, 'Save scenario'));
    }
}

function initialize(p, previous, retry = 0) {
    fileToken++;
    run?.cancel();
    selected = p;
    let current;
    current = createMission(selected, { retry, onChange: data => { if (run === current) draw(data); } });
    run = current;
    const s = current.snapshot();
    for (const element of document.querySelectorAll('[data-mission]')) {
        if (element.dataset.mission === p.preset) element.setAttribute('aria-current', 'page');
        else element.removeAttribute('aria-current');
    }
    populate(p);
    showSetup(s, previous);
    draw(s);
    for (const id of ['builder-note', 'file-note']) get(id).textContent = '';
}

async function start(all) {
    const current = run;
    const s = current.snapshot();
    if (!canAdvance(s.status)) return;
    const finish = startTask();
    fileToken++;
    await current.advance({ all, accept: s.status === 'gate' });
    if (current !== run) return;
    const end = current.snapshot();
    if (end.status === 'complete') finish('result');
    if (end.status === 'failed') dataUnavailable();
    if (['gate', 'complete', 'paused'].includes(end.status)) {
        const node = get('outcome');
        node.focus({ preventScroll: true });
        if (get('comparison').getBoundingClientRect().bottom > innerHeight || node.getBoundingClientRect().top < 0) {
            node.scrollIntoView({ block: 'start', behavior: 'instant' });
        }
    } else if (end.status === 'failed') reveal(get('retry'), true);
}
function edit() {
    fileToken++;
    populate(selected);
    builder.open = true;
    get('builder-note').textContent = 'This is a copy of the current setup. Change any field and preview it.';
    reveal(source, true);
}
function use(p) {
    initialize(p, selected);
    builder.open = false;
    replacePreset(link(p.preset));
    get('console').scrollIntoView({ block: 'start', behavior: 'instant' });
    // On a short viewport, read the setup before advancing the first step.
    const target = next.getBoundingClientRect().bottom <= innerHeight - 4 ? next : get('question');
    reveal(target, true);
}
function fromURL() {
    const q = new URLSearchParams(location.search);
    const validID = q.getAll('mission').length === 1;
    const id = validID ? q.get('mission') : null;
    let p = defaultPlan(id);
    let alert = q.has('mission') && (!validID || !Object.hasOwn(missions, id)) ?
        'Unknown preset. Check the setup before running.' : '';
    if (q.getAll('from').includes('assistant')) {
        replacePreset(link(p.preset));
        try {
            const raw = sessionStorage.getItem('mission-preview-v1');
            sessionStorage.removeItem('mission-preview-v1');
            if (!validID || q.getAll('from').length !== 1) throw new Error();
            p = preview(readTransfer(raw, 'value', 'time', 2048));
            if (p.preset !== id) throw new Error();
            alert = 'Assistant proposal. Review the settings before running locally.';
        } catch {
            p = defaultPlan(id);
            alert = 'No current proposal. The standard example is shown.';
        }
    }
    initialize(p, defaultPlan(p.preset));
    if (alert) get('progress').textContent = alert;
}

for (const m of Object.values(missions)) source.append(el('option', { value: m.id }, m.source.split(' · ')[0]));
source.addEventListener('change', () => populate(plan(source.value)));
count.addEventListener('change', () => {
    describePath();
    get('review').disabled = count.value === 'one';
    get('review').checked = count.value !== 'one';
});
get('sample').addEventListener('click', () => {
    fileToken++;
    try {
        const p = sampled(source.value, get('seed').valueAsNumber);
        for (const [key, value] of Object.entries(p.controls)) get('setting-' + key).value = value;
        get('builder-note').textContent = 'Selected controls with seed ' + p.seed + '. Review and preview before running.';
    } catch { get('builder-note').textContent = 'Use a whole-number seed from 0 to 999999.'; }
});
get('apply').addEventListener('click', () => {
    try { use(compose()); }
    catch (error) { get('builder-note').textContent = error.message; }
});
get('build-own').addEventListener('click', e => { e.preventDefault(); edit(); });
get('advance').addEventListener('click', () => start(false));
get('run-all').addEventListener('click', () => start(true));
get('cancel').addEventListener('click', () => { fileToken++; run.cancel(); reveal(get('retry'), true); });
get('pause').addEventListener('click', () => { fileToken++; run.pause(); });
builder.addEventListener('input', () => { fileToken++; });
get('retry').addEventListener('click', () => {
    initialize(selected, null, run.snapshot().retry + 1);
    start(true);
});
get('fork').addEventListener('click', edit);
get('reload').addEventListener('click', () => location.reload());
get('reset').addEventListener('click', () => {
    get('save').open = false;
    use(plan(selected.preset));
});
get('export').addEventListener('click', () => download('scenario-' + selected.preset + '.json', exportPlan(selected)));
get('import').addEventListener('change', async e => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const token = ++fileToken;
    try {
        if (file.size > scenarioBytes) throw new Error();
        const p = importPlan(await file.text());
        if (fileToken !== token) return;
        use(p);
        get('progress').textContent = 'Validated scenario. Review the controls before running.';
    } catch {
        if (fileToken === token) get('file-note').textContent = 'Use a current 4 KiB or smaller scenario file. The current run is unchanged.';
    }
});
copyLink(get('copy'), () => link(selected.preset).href);
window.addEventListener('pagehide', () => {
    fileToken++;
    if (['running', 'pausing'].includes(run.snapshot().status)) run.cancel();
});
document.addEventListener('click', e => {
    if (e.target.closest('a[href="#save"]')) get('save').open = true;
});
enableLabHeader();
get('console').hidden = get('builder-tools').hidden = get('build-own').hidden = false;
fromURL();
get('fallback').hidden = true;
followSections('save', 'builder');
