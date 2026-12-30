import { el } from './lab-ui.js';
import { action, link as pageLink, cite as citation, p, evidence as example } from './ask-view.js';
import { priority, interview, compareJob, jobInput, applyJob } from './job-match.js?v=584debff2977';

export const form = {
    heading: 'Compare a job description', label: 'Public role title or requirements', action: 'Compare locally',
    placeholder: 'Required · Python, Kubernetes, RAG\nPreferred · AWS, Terraform', caption: 'Role comparison',
    share: 'Your full text, the listed requirements and supporting public facts will be sent. Do not include applicant details, internal hiring notes or contact information.',
    starters: [
        'AI Platform Engineer\nRequired: Python, Kubernetes, Docker and RAG\nPreferred: AWS, Terraform',
        'Software Security Engineer\nRequired: STIGs, static analysis, Python and software security reviews\nPreferred: Security+',
        'Flight Software Engineer\nRequired: C++, embedded systems, five years of flight experience and an active clearance\nPreferred: a graduate degree'
    ]
};

export function match(text, index) {
    const result = compareJob(text, index);
    return { result, input: result.strongest ? jobInput(result) : null, validate: raw => applyJob(raw, result) };
}

// Opening a source keeps the comparison here without saving the posting.
function separateTab(anchor) {
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.append(el('span', { class: 'ask-source-arrow', 'aria-hidden': 'true' }, '↑'),
        el('span', { class: 'hm-sr-only' }, ' (opens in a new tab)'));
    return anchor;
}
const link = (href, title) => separateTab(pageLink(href, title));
const cite = fact => separateTab(citation(fact));
const evidence = (fact, lead) => example(fact, lead, cite);

const support = { direct: 'Direct evidence', adjacent: 'Adjacent experience', gap: 'Evidence gap' };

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

export function render(result, index, selected) {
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
        strongest.boundary ? p(strongest.boundary, 'lab-muted') : null
    ] : [p('This description needs a direct conversation. No confirmed example covers the requested qualifications.', 'lab-lead')];
    return [...intro, p('Direct evidence covers the named skill only. Links open in a new tab so you can keep this comparison here.', 'lab-muted'),
        result.hidden ? p('Instruction-like text was excluded. Only public claims can support a match.', 'lab-note') : null,
        controls, items];
}
