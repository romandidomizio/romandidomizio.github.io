import { byId as get, el, download } from './lab-ui.js';
import { priority, interview } from './job-match.js';
import { missions } from './lab-catalog.js';
import { changes, exportPlan, plan, variant } from './scenarios.js';
import { transfer } from './plan-request.js';

const p = (text, cls = '') => el('p', { class: cls }, text);
const link = (href, title) => el('a', { href }, title);
const support = { direct: 'Direct evidence', adjacent: 'Adjacent experience', gap: 'Evidence gap' };
const cite = row => el('a', { href: row.url, class: 'citation' },
    row.scope + (row.url.endsWith('.pdf') ? ' (PDF)' : ''));
const action = (text, fn, primary = false) => {
    const element = el('button', { type: 'button', class: primary ? 'hm-btn hm-btn-primary' : '' }, text);
    element.addEventListener('click', fn);
    return element;
};

function evidence(fact, first = false) {
    return el('div', { class: 'answer-item' }, p(fact.text, first ? 'lab-lead' : ''), cite(fact));
}

function answer(result, index) {
    const facts = result.ids.map(id => index.get(id));
    return [
        ...facts.map((f, i) => evidence(f, !i)),
        result.note ? p(result.note, 'lab-note') : null,
        ...(!facts.length ? [el('div', { class: 'lab-actions' }, link('/experience.html', 'Work experience'),
            link('/certifications.html', 'Credentials'), link('/education.html', 'Education'))] : []),
        facts.length ? el('details', {}, el('summary', {}, 'Sources and review dates'),
            ...facts.map(f => el('p', { class: 'lab-muted' },
                f.attribution + ' · Checked ' + f.date + ' · ', el('code', {}, f.id)))) : null
    ];
}
function requirement(row, index, seen) {
    const match = row.fact ? index.get(row.fact) : null;
    const repeated = match && seen.has(match.id);
    if (match) seen.add(match.id);
    const special = ['clarify', 'excluded'].includes(row.group);
    const limitation = row.group === 'clarify' ? 'The wording conflicts. Confirm the requirement before treating it as a match.' :
        row.group === 'excluded' ? 'The description appears to exclude this requirement. Check its wording.' :
            row.boundary || (!match ? 'No confirmed example in the selected public evidence.' : '');
    const label = special ? priority[row.group] : priority[row.group] + ' · ' + support[row.kind];
    const follow = row.id === 'graduate' || row.id === 'degree' ? link('/education.html', 'Review education') :
        row.id.startsWith('other-cert') ? link('/certifications.html', 'Review credentials') :
        row.id === 'years' || row.id === 'seniority' ? link('/experience.html', 'Review role dates') :
        link('/#contact', 'Check with Roman');
    return el('article', { class: 'job-row' },
        p(label, row.kind === 'gap' ? 'lab-warn' : row.kind === 'direct' ? 'lab-ok' : 'lab-label'),
        el('h4', {}, row.title),
        row.id.startsWith('other-') ? p(row.parts[0].text, 'source-text') : null,
        match ? repeated ? cite(match) : evidence(match) : null,
        limitation ? p(limitation, 'lab-muted') : null,
        !match && row.group !== 'excluded' ? follow : null,
        el('details', {}, el('summary', {}, 'Wording in the description'),
            el('ul', { class: 'excerpt' }, row.parts.map(part => el('li', {}, part.text)))));
}

function job(result, index, selected) {
    const strongest = result.strongest;
    const items = el('div', { id: 'job-detail' });
    const controls = el('div', { class: 'lab-actions', role: 'group', 'aria-label': 'Comparison view' });
    function choose(view) {
        for (const button of controls.children) button.setAttribute('aria-pressed', String(view === button.dataset.view));
        if (view === 'interview') {
            items.replaceChildren(el('h3', {}, 'Interview questions'),
                ...interview(result).map(q => el('div', { class: 'ask-question' }, p(q.title, 'lab-lead'),
                    q.id ? cite(index.get(q.id)) : link('/#contact', 'Ask Roman directly'))));
        } else {
            const rows = view === 'ramp' ? result.ramp :
                view === 'strong' ? result.rows.filter(r => r.kind === 'direct') : result.rows;
            const seen = new Set([strongest?.fact]);
            items.replaceChildren(el('h3', {}, { strong: 'Strongest evidence', ramp: 'Where Roman would need to ramp up',
                all: 'Requirement by requirement' }[view]),
            rows.length ? el('div', {}, rows.map(row => requirement(row, index, seen))) :
                p(view === 'strong' ? 'No direct match for these terms. Check adjacent examples and open questions.' :
                    'No further gaps found among the recognized terms. Verify the original wording and level with Roman.'));
        }
    }
    for (const [id, name] of [['all', 'All requirements'], ['strong', 'Strongest evidence'], ['ramp', 'Ramp-up areas'], ['interview', 'Interview questions']]) {
        const button = action(name, () => choose(id));
        button.dataset.view = id;
        button.setAttribute('aria-controls', 'job-detail');
        controls.append(button);
    }
    choose(selected);
    const intro = strongest ? [
        p(strongest.kind === 'direct' ? 'A strong interview example · ' + strongest.title :
            'A transferable example · ' + strongest.title, 'lab-label'),
        evidence(index.get(strongest.fact), true),
        strongest.kind === 'adjacent' ? p(strongest.boundary, 'lab-muted') : null
    ] : [p('This description needs a direct conversation. No confirmed example covers the requested qualifications.', 'lab-lead')];
    return [...intro, p('These are matches to recognized terms. A direct example supports the named skill only. There’s no fit score.', 'lab-muted'),
        result.hidden ? p('Instruction-like text was excluded. Only public claims can support a match.', 'lab-note') : null,
        controls, items];
}

function description(preset, c) {
    if (preset === 'audit') return 'Location evidence · ' + c.evidence;
    if (preset === 'capacity') return `${c.replicas} workers requested · ${c.memory} notes`;
    return `Window starting at ${c.start.toLocaleString('en-US')} · cutoff of ${c.votes} votes`;
}

function scenario(result) {
    const { preset, controls } = result;
    const m = missions[preset];
    const before = plan(preset);
    const changed = changes(before, result);
    const alternate = variant(result);
    const feedback = p('', 'lab-note');
    feedback.setAttribute('role', 'status');
    feedback.hidden = true;
    const proceed = action('Open preview', () => {
        try { location.assign(transfer(result, sessionStorage)); }
        catch {
            feedback.textContent = 'This tab cannot store the preview. Save the scenario here, open the Operations Center and choose “Save, reopen or share a scenario” to load it.';
            feedback.hidden = false;
        }
    }, true);
    return [p(m.origin + ' · ' + m.execution, 'lab-label'), p(m.question, 'lab-lead'),
        el('ol', {}, el('li', {}, 'Your run · ' + description(preset, controls)),
            el('li', {}, 'Compare · ' + description(preset, alternate.controls))),
        p(changed.length ? 'Changes from the preset · ' + changed.join(', ') : 'These are the preset settings.'),
        p('Two steps with a review checkpoint. Each step has a ten-second limit. The mission runs locally with $0 external API cost. ' + m.limits, 'lab-muted'),
        p('Opening the preview stores only the preset and its controls in this tab for a one-time transfer within five minutes. No prompt is included. You start the run separately.', 'lab-note'),
        el('div', { class: 'lab-actions' }, proceed,
            action('Save scenario (JSON)', () => download('scenario-' + preset + '.json', exportPlan(result))),
            link('/operations.html#builder', 'Operations Center')), feedback];
}

export function present({ task, result, mode, view }, index) {
    const title = { ask: result.ids?.length ? 'What the evidence shows' : 'An open question',
        job: 'Role comparison', scenario: 'Review the proposal' };
    get('answer-title').textContent = title[task];
    get('answer-source').textContent = mode;
    const nodes = task === 'job' ? job(result, index, view) : task === 'scenario' ? scenario(result) : answer(result, index);
    get('answer-body').replaceChildren(...nodes.filter(Boolean));
    get('answer').hidden = false;
    get('answer').focus({ preventScroll: true });
    get('answer').scrollIntoView({ block: 'start', behavior: 'instant' });
}
