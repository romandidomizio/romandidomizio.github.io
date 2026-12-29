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

// Only the local search can name one of these destinations.
const profile = ['https://github.com/romandidomizio', 'Roman’s GitHub profile'];
const samples = ['/engineering.html#code', 'Browse pinned examples'];
const tests = ['/engineering.html#evaluation', 'Read the test instructions'];
const references = {
    profile: { title: 'Roman on GitHub', links: [profile, samples] },
    code: { title: 'Public code', links: [samples, profile],
        note: 'The engineering page links to the rover notebook, the alert lab, Sugar and Mancala.' },
    site: { title: 'Website source', links: [tests, samples],
        note: 'The personal site entry links to the repository. The test instructions include the exact revision used for the published results.' },
    notebook: { title: 'Curiosity notebook and lab code', links: [
        ['/engineering.html#code', 'Compare the notebook and lab code'], tests
    ] },
    tests: { title: 'Reproduce the portfolio tests', links: [tests],
        note: 'Use Python 3.12 and Node 24. From the portfolio repository, run the short checks with this command.',
        command: 'python3 _tools/evaluate.py' },
    demo: { title: 'Course project demo', links: [],
        note: 'The project entry includes a video. I can’t verify a public repository for this shared project.' },
    project: { title: 'HackCU launch', links: [],
        note: 'The experience entry links to the team’s published website.' }
};
export const referenceTitle = key => references[key]?.title;

function answer(result, index) {
    const facts = result.ids.map(id => index.get(id));
    const destination = references[result.navigation];
    return [
        ...facts.map((f, i) => evidence(f, !i)),
        result.note ? p(result.note, 'lab-note') : null,
        destination?.note ? p(destination.note) : null,
        destination?.command ? el('p', {}, el('code', {}, destination.command)) : null,
        destination?.command ? p('Full reproduction also needs the research data.', 'lab-muted') : null,
        destination?.links.length ? el('div', { class: 'lab-actions' },
            ...destination.links.map(([url, label]) => link(url, label))) : null,
        ...(!facts.length && !destination ? [el('div', { class: 'lab-actions' }, link('/experience.html', 'Work experience'),
            link('/certifications.html', 'Credentials'), link('/education.html', 'Education'))] : []),
        facts.length ? el('details', {}, el('summary', {}, 'Sources and review dates'),
            ...facts.map(f => el('p', { class: 'lab-muted' },
                f.attribution + ' · Checked ' + f.date + ' · ', el('code', {}, f.id)))) : null
    ];
}

export function present({ task, result, mode, view }, index, render = answer) {
    const title = { ask: referenceTitle(result.navigation) ?? (result.ids?.length ? 'What the evidence shows' : 'An open question'),
        job: 'Role comparison', scenario: 'Review the proposal' };
    get('answer-title').textContent = title[task];
    get('answer-source').textContent = mode;
    const nodes = render(result, index, view);
    get('answer-body').replaceChildren(...nodes.filter(Boolean));
    get('answer').hidden = false;
    get('answer').focus({ preventScroll: true });
    get('answer').scrollIntoView({ block: 'start', behavior: 'instant' });
}
