import { byId as get, el } from './lab-ui.js';

export const p = (text, cls = '') => el('p', { class: cls }, text);
export const link = (href, title) => el('a', { href }, title);
export const cite = row => el('a', { href: row.url, class: 'citation' },
    row.scope + (row.url.endsWith('.pdf') ? ' (PDF)' : ''));
export const action = (text, fn, primary = false) => {
    const element = el('button', { type: 'button', class: primary ? 'hm-btn hm-btn-primary' : '' }, text);
    element.addEventListener('click', fn);
    return element;
};

export function evidence(fact, first = false, source = cite) {
    return el('div', { class: 'answer-item' }, p(fact.text, first ? 'lab-lead' : ''), source(fact));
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

export function present({ task, result, mode, view }, index, render = answer) {
    const title = { ask: result.ids?.length ? 'What the evidence shows' : 'An open question',
        job: 'Role comparison', scenario: 'Review the proposal' };
    get('answer-title').textContent = title[task];
    get('answer-source').textContent = mode;
    const nodes = render(result, index, view);
    get('answer-body').replaceChildren(...nodes.filter(Boolean));
    get('answer').hidden = false;
    get('answer').focus({ preventScroll: true });
    get('answer').scrollIntoView({ block: 'start', behavior: 'instant' });
}
