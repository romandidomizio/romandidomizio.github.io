import { byId as get, download, el, table, labStep } from './lab-ui.js';
import { copyLink } from './copy.js';
import { enableLabHeader, followSections, presetHistory } from './history.js';
import { resetDetails, seekResult } from './control-fields.js';
import { inspector } from './run-inspector.js';
import { runSimulation, simulationTrace, walkSeed, exportSimulation, importSimulation, artifactLimit } from './simulation-engine.js';

const inspect = inspector();
const buttons = ['original', 'fix-a', 'fix-b'].map(get);
const statuses = { completed: 'Completed', violation: 'Rule violation', review: 'Needs an author', limit: 'At the step limit', 'dead-end': 'Dead end' };
const label = s => statuses[s] ?? s;
const names = items => items.join(', ') || 'None';
const ratio = ({ hit, total }) => hit + '/' + total;
const link = id => new URL(id === 'stamp' ? '/simulation.html' : '/simulation.html?story=directions', location.origin);
const option = (value, name) => el('option', { value }, name);
const text = (value, cls = '') => el('p', { class: cls }, value);
const items = s => s.items.length ? s.items.join(' + ') : 'Empty';
const pressing = (node, active) => node.setAttribute('aria-pressed', String(active));
let current, ticket = 0;
const replacePreset = presetHistory(fromURL);

function fromURL() {
    const request = new URLSearchParams(location.search).getAll('story');
    draw(runSimulation({ scenario: request.length === 1 && request[0] === 'directions' ? 'directions' : 'stamp' }));
}

function issue() {
    const { story, advice, before } = current;
    get('festival-name').textContent = story.title;
    get('question').textContent = story.question;
    get('setup').textContent = story.intro;
    get('invariant').textContent = 'Rule · ' + story.invariant;
    if (advice) {
        get('route').replaceChildren(el('blockquote', {}, '“' + advice.instruction + '”'),
            ...advice.doors.map(d => text(`${d.title} · ${d.matches.length}/${d.total} clues (${names(d.matches)})`, 'lab-muted')));
        get('problem').textContent = advice.ambiguous ?
            'Both doors match the wording. The inventory test cannot pick the intended recipient.' :
            'Only the east studio matches every named clue.';
    } else {
        const path = before.shortestFailure.steps;
        get('route').replaceChildren(text('Original · Shortest failure', 'lab-muted'),
            el('ol', { class: 'story-path' }, path.map(step =>
                el('li', { class: step.problem ? 'lab-warn' : null }, step.problem ? 'Try to ' + step.label.toLowerCase() : step.label))));
        get('problem').textContent = path.at(-1).problem;
    }
    const other = story.id === 'stamp' ? 'directions' : 'stamp';
    get('other').href = link(other).href;
    get('other').textContent = other === 'stamp' ? 'Try the stamp card' : 'Try the two striped doors';
}

function explain() {
    const { after, story, advice, options, comparison: c } = current;
    const chosen = story.fixes.find(f => f.id === options.fix);
    let finding;
    if (advice) {
        if (after.stats.review) finding = 'Every walk pauses for the author. Both deliveries stay on hold.';
        else if (options.decision !== 'pending') finding = 'The author chose the ' + after.endings[0].toLowerCase() + '. The original wording still fits both doors.';
        else finding = advice.ambiguous ? 'All deliveries pass the inventory check. The intended door is still unknown.' :
            'Every walk reaches the east studio. A reader still needs to test the revised instruction.';
    } else if (c.fixed) {
        finding = c.lostEndings.length ?
            `The rule holds. But ${c.lostPaths} previously successful routes are gone, including the route to a blue ribbon.` :
            'The rule holds and every previously successful route stays open, including the blue ribbon.';
    } else {
        finding = after.stats.violations ?
            `${after.stats.violations} of ${options.trials} simulated walks attempt to use the seal without a card.` :
            'These walks missed the failure. The search still found an attempt to use the seal without a card.';
    }
    const notes = [text(finding, after.shortestFailure || after.stats.review || c.lostEndings.length ? 'lab-warn' : 'lab-lead'),
        text(chosen.detail, 'lab-muted')];
    if (after.stats.limited) notes.push(text('At the ten-action limit · ' + after.stats.limited + ' of ' + options.trials + ' walks.', 'lab-muted'));
    get('consequence').replaceChildren(...notes);
    get('author').hidden = options.fix !== 'pause';
    for (const b of document.querySelectorAll('[data-door]')) pressing(b, b.dataset.door === options.decision);
    story.fixes.forEach((f, i) => {
        buttons[i].textContent = f.label;
        buttons[i].dataset.fix = f.id;
        pressing(buttons[i], f.id === options.fix);
    });
}

const traceChoices = {
    selected: ['Example', 'Selected story · Example path'],
    failure: ['Failure', 'Original story · Shortest failure'],
    lost: ['Lost route', 'Original story · Shortest route lost'],
    after: ['Run seed', 'Selected story'],
    before: ['Base seed', 'Original story']
};

function traces() {
    const { before, after, options, comparison } = current;
    const fields = ['selected'];
    if (before.shortestFailure) fields.push('failure');
    if (comparison.shortestLost) fields.push('lost');
    fields.push('after', 'before');
    get('trace-kind').replaceChildren(...fields.map(key => option(key, traceChoices[key][0])));
    if (options.fix === 'original' && before.shortestFailure) get('trace-kind').value = 'failure';
    const changed = [], same = [];
    current.seeds.forEach((seed, i) => {
        const group = before.samples[i].status === after.samples[i].status ? same : changed;
        group.push(option(seed, String(seed)));
    });
    // Keep seeds with a changed outcome easy to find in the native menu.
    get('walk-seed').replaceChildren(...(changed.length ? [
        el('optgroup', { label: 'Status changed' }, changed),
        ...(same.length ? [el('optgroup', { label: 'Same status' }, same)] : [])
    ] : same));
    follow();
}
function follow() {
    const kind = get('trace-kind').value;
    const seeded = ['after', 'before'].includes(kind);
    get('pick-seed').hidden = !seeded;
    const walk = seeded ? walkSeed(current, kind, Number(get('walk-seed').value)) :
        kind === 'failure' ? current.before.shortestFailure : kind === 'lost' ? current.comparison.shortestLost : current.after.example;
    const state = (title, s) => el('div', {}, el('dt', {}, title), el('dd', {}, s.title, el('span', {}, 'Inventory · ' + items(s))));
    const steps = walk.steps.map(s => el('li', {},
        el('strong', {}, s.label),
        el('dl', {}, state('Before', s.before), state('After', s.after)),
        s.problem ? text(s.problem, 'lab-warn') : s.reviewer ? text(s.reviewer, 'lab-ok') : null));
    const source = walk.seed == null ? 'Graph search' : 'Seed ' + walk.seed;
    const i = seeded ? current.seeds.indexOf(walk.seed) : -1;
    const summary = i < 0 ? traceChoices[kind][1] :
        'Original · ' + label(current.before.samples[i].status) + '. Selected · ' + label(current.after.samples[i].status) + '.';
    const path = seeded ? traceChoices[kind][1] + ' · ' : '';
    get('walk').replaceChildren(text(summary, 'lab-muted'), text(path + source + ' · ' + label(walk.status), 'lab-label'),
        el('ol', { class: 'walk-steps' }, steps), text(walk.reason, 'lab-lead'));
    get('editor').hidden = !current.advice;
    const original = kind === 'before' || kind === 'lost';
    get('editor').textContent = current.advice ? 'Editorial note · ' + (original ?
        'The original instruction names only stripes and steps. Both doors fit.' : current.advice.note) : '';
}

function compare() {
    const { options, before, after, comparison: c, timing } = current;
    const selected = current.story.fixes.find(f => f.id === options.fix).label;
    const row = (name, read) => [name, read(before), read(after)];
    const rows = [
        row('Completed walks', x => x.stats.completed), row('Rule violations', x => x.stats.violations),
        row('Awaiting review', x => x.stats.review), row('Step limit', x => x.stats.limited),
        row('Dead ends reached', x => x.stats.deadEnds), row('Reachable states', x => x.states.length),
        row('Branches tried', x => ratio(x.coverage)), row('Paths tried', x => ratio(x.paths)),
        row('Possible endings', x => names(x.endings))
    ];
    const same = options.fix === 'original';
    const head = same ? ['Measure', 'Original'] : ['Measure', 'Original', selected];
    const caption = `${options.trials} simulated walks · Starting seed ${options.seed}`;
    const summary = same ? [text('Choose a change above to compare the same seeds.', 'lab-muted')] : [
        text(`Previously completed paths no longer available · ${c.lostPaths}. Endings lost · ${names(c.lostEndings)}.`),
        text(`Of these ${options.trials} seeds, ${c.repairedSeeds.length} went from a violation to completion, ${c.regressedSeeds.length} stopped completing and ${c.changedEndings.length} finished at a different ending.`, 'lab-muted')];
    if (c.shortestLost) {
        const lost = el('button', { type: 'button' }, 'Show a lost route');
        lost.addEventListener('click', () => {
            get('trace-kind').value = 'lost';
            follow();
            get('trace-kind').focus({ preventScroll: true });
            get('routes').scrollIntoView({ block: 'start', behavior: 'instant' });
        });
        summary.push(lost);
    }
    get('counts').replaceChildren(table(caption, head, rows.map(r => r.slice(0, head.length))),
        text('Fractions use all reachable choices or bounded paths in that version. A repair can shrink the denominator.', 'lab-muted'), ...summary);
    get('graph-choice').value = same ? 'before' : 'after';
    showGraph();
    const measure = (title, d) => [title, d.median.toFixed(2), d.min.toFixed(2) + '–' + d.max.toFixed(2)];
    get('timing').replaceChildren(table('Elapsed time per evaluation', ['Version', 'Median (ms)', 'Range (ms)'],
        [measure('Original', timing.before), measure(selected, timing.after)].slice(0, same ? 1 : 2)),
        text(`After ${timing.warmup} warm-up pair I time ${timing.runs} pairs in alternating order in this tab. Each evaluation includes graph search, bounded paths and the seeded batch. Drawing and file handling are separate. Short runs can round to zero on this clock.`));
}

function showGraph() {
    const report = current[get('graph-choice').value];
    const paths = report.paths.untested;
    get('graph').replaceChildren(text('Loops · ' + names(report.cycles)), text('Dead-end states · ' + names(report.deadEnds.map(d => d.title))),
        text('Unreachable choices · ' + names(report.unreachable)), text('Disabled choices · ' + names(report.disabled)),
        table('Reachable scenes and inventories', ['Scene', 'Inventory', 'Status'],
            report.states.map(s => [s.title, items(s), label(s.status)])),
        table('Branch attempts', ['Choice', 'From', 'To', 'Tries'],
            report.branches.map(b => [b.label, b.from, b.to, !b.enabled ? 'Disabled' : b.reachable ? b.attempts : 'Unreachable'])),
        el('h3', {}, 'Unsampled paths · ' + paths.length),
        paths.length ? el('ol', {}, paths.map(p => el('li', {}, p.labels.join(' → ') + ' · ' + label(p.status)))) :
            text('This set of walks reached every bounded path.'));
}

function draw(result) {
    ticket++;
    current = result;
    const { options } = current;
    get('seed').value = options.seed;
    get('trials').value = options.trials;
    get('rerun-result').textContent = get('file-status').textContent = '';
    issue();
    explain();
    traces();
    compare();
    inspect(...simulationTrace(current));
    get('fallback').hidden = true;
    get('play').hidden = get('workbench').hidden = false;
}
function rerun(changes) {
    draw(runSimulation({ ...current.options, ...changes }));
    labStep();
}
for (const button of buttons) button.addEventListener('click', () => {
    rerun({ fix: button.dataset.fix, decision: 'pending' });
    seekResult(get(current?.options.fix === 'pause' ? 'author' : 'consequence'));
});
for (const button of document.querySelectorAll('[data-door]')) button.addEventListener('click', () => {
    rerun({ decision: button.dataset.door });
    seekResult(get('consequence'));
});
get('trace-kind').addEventListener('change', follow);
get('walk-seed').addEventListener('change', follow);
get('graph-choice').addEventListener('change', showGraph);
get('reset').addEventListener('click', () => {
    resetDetails();
    draw(runSimulation({ scenario: current.story.id }));
    get('question').tabIndex = -1;
    get('question').focus({ preventScroll: true });
    get('festival').scrollIntoView({ block: 'start', behavior: 'instant' });
});
get('replay').addEventListener('input', () => {
    ticket++;
    get('rerun-result').textContent = 'Rerun to use the new values.';
});
get('replay').addEventListener('submit', event => {
    event.preventDefault();
    try {
        rerun({ seed: get('seed').valueAsNumber, trials: get('trials').valueAsNumber });
        get('rerun-result').textContent = 'Updated the walks and coverage above.';
        seekResult(get('counts'));
    } catch {
        get('rerun-result').textContent = 'Check the seed and sample size. Both must be whole numbers in the ranges shown.';
    }
});
get('save-file').addEventListener('click', () => download('festival.json', exportSimulation(current)));
get('read-file').addEventListener('change', async e => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const load = ++ticket;
    try {
        if (file.size > artifactLimit) throw new RangeError();
        const source = await file.text();
        if (ticket !== load) return;
        draw(importSimulation(source));
        replacePreset(link(current.story.id));
        get('file-status').textContent = 'Replayed ' + current.story.title + '. Review the updated result above.';
    } catch {
        if (ticket === load) get('file-status').textContent =
            'Choose an unchanged festival JSON export of 64 KiB or less. The current story is unchanged.';
    }
});
window.addEventListener('pagehide', () => ticket++);
fromURL();
followSections('transfer');
enableLabHeader();
get('share-example').hidden = false;
copyLink(get('share-example'), () => link(current.story.id).href);
