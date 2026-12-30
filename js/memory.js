import { byId as get, download, el, loadJSON, rate, table, labStep, dataUnavailable } from './lab-ui.js';
import { copyLink } from './copy.js';
import { withDeadline } from './deadline.js';
import { enableLabHeader, followSections, presetHistory } from './history.js';
import { inspector } from './run-inspector.js';
import { controls, resetDetails, seekResult, showInputError, readResult } from './control-fields.js';
import { memoryDefaults, memoryFields, compareMemory, memoryTrace } from './memory-engine.js';

const trace = inspector();
const panel = get('memory-result');
const examples = {
    handoff: [{ memory: 'private', handoffs: false }, { handoffs: true },
        'Private notes stay outside the coordinator’s search. A direct handoff can supply the missing allocation.'],
    context: [{}, { contextTokens: 40 },
        'The same search returns three updates. The smaller context retains only the first complete record.'],
    correction: [{ scenario: 'conflict' }, { scenario: 'corrected' },
        'Two version 2 notes disagree. A version 3 correction resolves the conflict.'],
    ranking: [{ seed: 1000, retrieval: 'lexical' }, { retrieval: 'vector' },
        'At seed 1,000, lexical search ranks the p95 definition second and the revised budget fourth. The top three miss the budget.']
};
const roles = { planner: 'Planner', researcher: 'Researcher', reviewer: 'Reviewer', coordinator: 'Coordinator' };
const claims = { maxReplicas: 'Workers', budgetUsd: 'Budget (USD)', targetMs: 'p95 limit (ms)' };
const joined = ids => ids.length ? ids.join(', ') : 'None';
let library, pair, active, role = 'coordinator', dirty = false, attempt;
const replacePreset = presetHistory(() => {
    // A pending load reads the current URL once its records arrive.
    if (library) fromURL();
});
const fields = controls(memoryFields, [
    ['Evidence', ['scenario', 'memory', 'handoffs']],
    ['Search and context', ['retrieval', 'k', 'contextTokens']],
    ['Review and replay', ['citations', 'verification', 'seed']]
], () => {
    dirty = true;
    get('settings-status').textContent = get('pending-settings').textContent = 'These edits have not been applied yet.';
});

function value(v) { return typeof v === 'boolean' ? v ? 'on' : 'off' : String(v); }
function rows(step) {
    return [
        ['Searchable', joined(step.searchable)], ['Received', joined(step.received)],
        ['Attached separately', joined(step.attached)], ['Dropped for space', joined(step.dropped)],
        ['Passed forward', joined(step.handoff)]
    ];
}
function showRole(id) {
    role = id;
    const step = active.steps.find(s => s.role === id);
    for (const button of get('role-buttons').children) button.setAttribute('aria-pressed', String(button.dataset.role === id));
    const details = get('role-detail');
    const facts = el('dl', {}, ...rows(step).flatMap(([k, v]) => [el('dt', {}, k), el('dd', {}, v)]));
    const sourceView = el('details', {}, el('summary', {}, 'Available, received and forwarded sources'), facts);
    const heading = el('h3', {}, roles[id] + ' · ' + step.tokens + ' of ' + active.config.contextTokens + ' context tokens');
    const context = new Set(step.context.map(r => r.id));
    const notes = step.retrieved.map(r => {
        const state = context.has(r.id) ? 'Kept' : 'Dropped';
        return el('li', {},
            el('p', { class: 'lab-label' }, 'Rank ' + r.rank + ' · ' + r.id + ' · ' + state),
            el('p', {}, r.text),
            el('p', { class: 'lab-muted' }, 'Cosine ' + r.score.toFixed(3) +
                (r.relevant ? ' · Relevant in this example' : ' · Outside the current evidence set')));
    });
    const additional = step.context.filter(r => !step.retrieved.some(x => x.id === r.id)).map(r =>
        el('li', {}, el('p', { class: 'lab-label' }, r.id + ' · ' + (step.received.includes(r.id) ? 'Received' :
            step.attached.includes(r.id) ? 'Attached' : 'Original brief')), el('p', {}, r.text)));
    details.replaceChildren(heading, el('p', { role: 'status' }, step.summary),
        el('p', { class: 'lab-muted' }, active.model),
        el('p', { class: 'lab-muted' }, step.role === 'planner' ? 'The planner starts with the supplied brief.' :
            active.config.retrieval === 'off' ? 'Search disabled. No query ran.' : 'Query · ' + active.query),
        sourceView, el('h4', {}, 'Ranked search results'),
        notes.length ? el('ol', {}, notes) : el('p', {}, 'This step has no direct search results.'),
        ...(additional.length ? [el('h4', {}, 'Other notes in context'), el('ul', {}, additional)] : []));
}

function compareView() {
    const { key, before, after } = pair;
    const label = memoryFields[key].label;
    const show = c => value(c.config[key]);
    const entry = (title, f) => [title, f(before), f(after)];
    get('difference').textContent = `${label} · ${show(before)} → ${show(after)}. Seed ${before.config.seed} and every other setting stay the same. The role detail follows the ${active === before ? 'first' : 'second'} run.`;
    get('comparison-table').replaceChildren(
        table('Coordinator outcomes · ' + label, ['Measure', show(before), show(after)], [
            entry('Decision', p => p.recommendation.status),
            entry('Current constraints retained', p => p.metrics.retained + '/' + p.metrics.total),
            entry('Search recall at k', p => p.metrics.hits + '/' + p.metrics.relevant + ' (' + rate(p.metrics.recallAtK) + ')'),
            entry('Supported citations', p => p.metrics.cited ? p.metrics.supported + '/' + p.metrics.cited : '–'),
            entry('Unsupported statements', p => p.metrics.unsupported),
            entry('Missing values', p => p.metrics.missing),
            entry('Tokens across four roles', p => p.metrics.tokens),
            entry('External API cost', () => '$0')
        ]),
        el('p', { class: 'lab-muted' }, 'Search recall counts direct matches before handoffs. A dash means no citations. The token count includes repeated reads. Local compute is unmeasured.'),
        el('div', { class: 'lab-actions' }, ...[before, after].map(p => {
            const button = el('button', { type: 'button', 'aria-pressed': String(p === active) }, 'Inspect ' + show(p));
            button.addEventListener('click', () => {
                active = p;
                draw();
                const title = get('roles');
                title.tabIndex = -1;
                title.focus({ preventScroll: true });
                title.scrollIntoView({ block: 'start', behavior: 'instant' });
            });
            return button;
        })));
}
function showSources() {
    const rec = active.recommendation;
    const list = rec.claims.map(c => {
        const record = library.records.find(r => r.id === c.source);
        const cited = rec.citations.includes(c.source);
        const state = c.conflict ? 'Conflict' : c.value == null ? 'Missing' :
            c.supported ? 'Supported' : cited ? 'Outdated' : 'Uncited';
        return el('li', {},
            el('strong', {}, claims[c.key] + ' · ' + (c.value ?? '–') + ' · ' + state),
            el('p', {}, record ? (cited ? 'Cited ' : 'Inspected ') + record.id + ' · ' + record.text :
                c.conflict ? 'The sources conflict. Request a correction.' :
                c.value == null ? 'No value survived in context.' :
                    (c.current ? 'Current value. ' : 'Earlier value. ') + 'Citations are off. Enable them to check the source.'));
    });
    get('claims').replaceChildren(el('ol', {}, list),
        el('p', { class: 'lab-muted' }, 'The verifier checks the proposed values against the current source IDs. A proposal needs three supported claims and active verification to proceed.'));
}
function draw() {
    const c = active.config;
    fields.fill(c);
    dirty = false;
    get('settings-status').textContent = get('pending-settings').textContent = '';
    const shared = c.memory === 'shared';
    get('visibility').textContent = shared ? 'Make notes private' : 'Share notes';
    get('forward').textContent = c.handoffs ? 'Stop handoffs' : 'Pass evidence';
    get('visibility').classList.toggle('hm-btn-primary', !shared && !c.handoffs);
    const rec = active.recommendation;
    panel.replaceChildren(el('p', { class: 'lab-label' }, c.memory + ' · handoffs ' + value(c.handoffs) + ' · ' +
        (c.retrieval === 'off' ? 'search off' : c.retrieval + ' search')),
        el('p', { class: active.constraint ? 'lab-ok' : 'lab-warn' }, rec.summary),
        el('p', { class: 'lab-muted' }, `${active.metrics.retained} of ${active.metrics.total} current constraints retained. Scenario · ${active.scenarioNote}`));
    if (!get('decision-tools').hidden) readResult(panel);
    compareView();
    showRole(role);
    showSources();
    trace(...memoryTrace(active));
}
function setPair(config, variation, text, useAfter = false) {
    pair = compareMemory(library, config, variation);
    active = useAfter ? pair.after : pair.before;
    get('example-note').textContent = text;
    draw();
}
function example(id) {
    const url = new URL(location.pathname, location.origin);
    if (id !== 'handoff') url.searchParams.set('example', id);
    replacePreset(url);
    fromURL();
    if (id !== 'handoff') {
        const from = get('comparison');
        from.tabIndex = -1;
        from.focus({ preventScroll: true });
        seekResult(from);
    }
}
function toggle(key) {
    if (dirty) {
        get('configure').open = true;
        get('pending-settings').textContent = 'Apply or discard your input changes first.';
        seekResult(get('pending-settings'));
        return;
    }
    const c = active.config;
    const next = key === 'memory' ? (c.memory === 'private' ? 'shared' : 'private') : !c.handoffs;
    setPair(c, { [key]: next }, 'The first column preserves the previous settings.', true);
    labStep();
    seekResult(panel);
}
function fromURL() {
    role = 'coordinator';
    const params = new URLSearchParams(location.search);
    const single = key => params.getAll(key).length === 1 ? params.get(key) : null;
    const id = single('example');
    if (id && Object.hasOwn(examples, id)) {
        setPair(...examples[id]);
        return;
    }
    const seed = single('seed');
    const c = { ...memoryDefaults, memory: single('memory') === 'shared' ? 'shared' : 'private',
        handoffs: single('handoffs') === 'on', seed: /^\d{1,6}$/.test(seed) ? Number(seed) : 42 };
    setPair(c, { handoffs: !c.handoffs }, 'Try forwarding the current evidence without changing who can search it.');
}

for (const [i, [id, name]] of Object.entries(roles).entries()) {
    const button = el('button', { type: 'button', 'data-role': id },
        el('span', {}, '0' + (i + 1)), name);
    button.addEventListener('click', () => { showRole(id); seekResult(get('role-detail').firstElementChild); });
    get('role-buttons').append(button);
}
get('visibility').addEventListener('click', () => toggle('memory'));
get('forward').addEventListener('click', () => toggle('handoffs'));
for (const button of get('presets').children) button.addEventListener('click', () => {
    example(button.dataset.example);
    labStep();
    seekResult(get('difference'));
});
get('apply').addEventListener('click', () => {
    try {
        const config = fields.values();
        const keys = Object.keys(config).filter(key => config[key] !== active.config[key]);
        if (keys.length === 1 && keys[0] !== 'seed') {
            setPair(active.config, { [keys[0]]: config[keys[0]] }, 'Compared against the previous settings.', true);
        } else {
            setPair(config, { handoffs: !config.handoffs }, 'Compared against the opposite handoff policy under the same inputs.');
        }
        get('configure').open = false;
        labStep();
        get('decision').focus({ preventScroll: true });
        get('decision').scrollIntoView({ block: 'start', behavior: 'instant' });
    } catch (error) {
        showInputError(error);
    }
});
get('discard').addEventListener('click', () => {
    fields.fill(active.config);
    dirty = false;
    get('settings-status').textContent = 'Returned to the displayed controls.';
    get('pending-settings').textContent = '';
});
get('save').addEventListener('click', () => download('harbor-memory.json', {
    schema: 'harbor-comparison/1', origin: 'Independent fictional brief and notes',
    mode: 'Local role simulation · stored embeddings · no language model',
    selected: active === pair.before ? 'before' : 'after', ...pair
}));
get('reset').addEventListener('click', () => {
    replacePreset(location.pathname);
    resetDetails();
    fromURL();
    seekResult(panel);
});
get('tune').addEventListener('click', () => { get('configure').open = true; });
async function load() {
    attempt?.abort();
    attempt = new AbortController();
    const local = attempt;
    const note = get('fallback');
    note.setAttribute('aria-busy', 'true');
    get('retry').hidden = true;
    get('load-status').textContent = 'Reading the fictional notes…';
    try {
        const records = await withDeadline(signal => loadJSON('/data/memory/library.json', signal), local.signal);
        if (local !== attempt) return;
        library = records;
        fromURL();
        get('fallback').hidden = get('retry').hidden = true;
        get('load-status').textContent = '';
        get('decision-tools').hidden = get('workbench').hidden = false;
        followSections('comparison', 'roles', 'citations', 'configure', 'inspector');
    } catch {
        if (local === attempt) {
            dataUnavailable();
            library = null;
            get('load-status').textContent = 'The records could not be verified. Check your connection and retry.';
            get('retry').hidden = false;
        }
    } finally {
        if (local === attempt) {
            note.removeAttribute('aria-busy');
            note.removeAttribute('data-reserve');
        }
    }
}
get('retry').addEventListener('click', load);
enableLabHeader();
get('share-example').hidden = false;
copyLink(get('share-example'), () => {
    const url = new URL(location.pathname, location.origin);
    const query = new URLSearchParams(location.search).getAll('example');
    const id = query.length === 1 ? query[0] : null;
    if (Object.hasOwn(examples, id)) url.searchParams.set('example', id);
    return url.href;
});
load();
