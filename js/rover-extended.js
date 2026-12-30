import { el, fmt, table, download, keepInView, labStep } from './lab-ui.js';
import { copyLink } from './copy.js';
import { withDeadline } from './deadline.js';
import { inspector } from './run-inspector.js';
import { plot } from './telemetry-chart.js?v=f7e5fc344aa0';
import { checkEnabled, checkResearch, coordinate } from './rover-protocol.js';
import { renderMetrics } from './rover-metrics.js';
import { loadResearch, streamPanel } from './rover-stream.js';

const names = {
    statistical: 'Level', temporal: 'Recent change', isolation: 'Isolation forest', forest: 'Random forest'
};
const rationale = {
    'two-or-more': 'Two or more checks flag this endpoint.',
    'one-flag': 'One check flags this endpoint. The coordinator requests a second look.',
    'all-clear': 'No active check flags. The selected policy allows this clear.',
    'positive-neighbor': 'The active checks are quiet. A training example ends inside a marked interval, so I ask for review.',
    'insufficient-evidence': 'The third neighbor exceeds the validation distance limit. The workflow blocks an automatic clear.',
    'missing-evidence': 'I removed the evidence. The verifier cannot support an automatic decision.',
    'invalid-check': 'A score is unavailable. This case needs review.'
};
const fullRule = 'With valid inputs, two or more flags trigger an alert. One sends the case to review. With no flags, a distant or marked reference blocks an automatic clear.';
const score = n => Number(n.toPrecision(6));
const methods = [
    ['workflow','Full rule','All components'],
    ['withoutEvidence','Bypass','Bypass verification'],
    ['withoutLearned','Skip model','Remove learned check'],
    ['withoutStatistical','Skip level','Remove level check'],
    ['withoutTemporal','Skip change','Remove change check'],
    ['missing','File lost','Remove evidence file']
];
function trace(example, decision, policy, action) {
    const { id, checks, evidence } = example;
    const run = { id: id + '.' + policy, lab: 'msl', origin: 'Public MSL records', mode: 'Recorded scores + local routing' };
    const events = checks.map(c => {
        const enabled = checkEnabled(c.id, policy);
        return {
            id: c.id, name: names[c.id], input: id, output: enabled ? c.id + '.flag' : 'excluded', sources: [id],
            mode: 'Recorded score', reason: enabled ? c.flag ? 'flag' : 'quiet' : 'check-removed',
            status: enabled ? 'complete' : 'skipped',
            description: enabled ? 'I compare the offline score with its own frozen cutoff. Each check uses a different scale.' :
                'You removed this check. The coordinator uses the other two checks.',
            inputText: '50 readings ending at sample ' + example.end + '.',
            outputText: enabled ? `Test ${c.score} ${c.operator} ${c.cutoff} returns ${c.flag}.` :
                'Excluded. Its recorded score does not count toward this decision.',
            assumption: 'Features use only trailing history within the supplied stream.',
            failure: 'Without a valid score the verifier requires review.'
        };
    });
    const bypass = policy === 'withoutEvidence';
    const missing = policy === 'missing';
    events.push(
        { id: 'evidence', name: 'Retrieve', input: id, output: missing ? 'missing' : bypass ? 'excluded' : 'support', sources: [id],
            mode: 'Recorded neighbors', reason: missing ? 'file-unavailable' : bypass ? 'verification-bypassed' : 'nearest-training-windows',
            description: 'I searched disjoint training windows in ten standardized dimensions.',
            status: missing ? 'blocked' : bypass ? 'skipped' : 'complete',
            outputText: missing ? 'No evidence.' : bypass ? 'Bypassed. The rule ignores training references.' :
                'Third distance ' + score(evidence.distance) + '.',
            assumption: 'Cutoffs use development data only.', failure: 'Ask for review.' },
        { id: 'coordinator', name: 'Verify and route', input: 'flags-and-support', output: decision.route, sources: [id],
            parent: 'evidence', reason: decision.reason, status: decision.route === 'review' ? 'review' : 'complete',
            mode: 'Local calculation', description: rationale[decision.reason],
            assumption: missing ? 'Missing evidence sends every case to review.' :
                bypass ? 'Two or more flags trigger an alert. One triggers review. With no flags, this rule clears without looking at references.' :
                fullRule,
            failure: 'Unknown evidence never counts as support.' },
        { id: 'human', name: 'Your call', input: decision.route, output: action ?? 'undecided', sources: [id],
            parent: 'coordinator', reason: action ? 'visitor-decision' : 'waiting-for-visitor',
            mode: 'Independent practice', status: action ? 'complete' : 'review', action,
            description: 'Compare your call with the recorded endpoint. This exercise cannot change the research scores.',
            assumption: 'Only the last sample is scored.', failure: 'Skip the exercise and keep the frozen results.' }
    );
    return [run, events];
}

export async function mount({ host, signal, writeHistory }) {
    const [results, cases, calibration] = await withDeadline(batch => Promise.all(['results', 'cases', 'calibration']
        .map(key => loadResearch('/data/research/' + key + '.json', batch))), signal);
    if (signal.aborted) return;
    const bank = checkResearch(results, cases, calibration);
    const params = new URLSearchParams(location.search);
    const defaultCase = cases.cases.find(c => c.experiment === 'supervised' && c.tags.includes('counterpart'));
    let c = params.getAll('case').length === 1 ? bank.get(params.get('case')) ?? defaultCase : defaultCase;
    let active, stop, action;
    const experiment = el('select', {}, results.experiments.map(x =>
        el('option', { value: x.id }, x.id === 'published' ? 'Published' : 'Held out')));
    const picker = el('select', { id: 'replay-case' });
    const desc = el('p', { class: 'lab-muted' });
    const presets = el('div', { class: 'lab-actions' });
    const header = el('h2', { id: 'replay-question', tabindex: -1 });
    const chart = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    chart.setAttribute('class', 'signal-chart');
    chart.setAttribute('role', 'img');
    chart.setAttribute('aria-labelledby', 'replay-note');
    const caption = el('p', { class: 'lab-muted', id: 'replay-note' });
    const readings = el('details', { class: 'lab-scoreboard' });
    const checkTable = el('div');
    const outcome = el('p', { role: 'status', 'aria-atomic': 'true', class: 'lab-note' });
    const choice = el('div', { class: 'lab-actions', role: 'group', 'aria-label': 'Practice decision' });
    const policy = el('select', { id: 'replay-policy' }, methods.map(([key,label]) => el('option', { value: key }, label)));
    const verdict = el('p', { class: 'lab-lead' });
    const rationaleText = el('p');
    const comparison = el('p', { role: 'status', 'aria-atomic': 'true', class: 'lab-muted' });
    const policyResult = el('div', {}, el('label', {}, 'Try a change ', policy), comparison);
    const evidence = el('details', {}, el('summary', {}, 'Inspect the references'));
    const summary = el('div');
    const timeline = el('div');
    const metrics = el('div');
    const traceHost = el('div');
    const inspect = inspector(traceHost);
    const save = el('button', { type: 'button' }, 'Export replay');
    const reset = el('button', { type: 'button' }, 'Reset exercise');
    const share = el('button', { type: 'button', class: 'lab-link' }, 'Copy example link');
    const view = el('div', { class: 'lab-panel' }, header,
        el('div', { class: 'lab-split' },
            el('div', {}, chart, caption, readings, checkTable),
            el('div', {}, el('p', { class: 'lab-label' }, 'Recorded scores · Local decision rule'),
                verdict, rationaleText, choice, outcome, policyResult, evidence)));
    const method = el('details', {}, el('summary', {}, 'What I held out and what still overlaps'),
        el('p', {}, 'MSL-1 uses the first column of all 27 annotated Mars Science Laboratory channels. The 36 marked sequences come from 19 incident reports in the paper. The CSV lacks incident IDs, so I cannot establish independence across families.'),
        el('p', {}, 'For the published split I fit each reference on the first 75% of its unlabeled training stream. I set score cutoffs on the last 25% at the 99th percentile. I do not assume every training reading is normal.'),
        el('p', {}, 'For supervised transfer I repurpose the published test streams. I fit F, M and T families, select cutoffs that maximize F1 on D and S, and hold C and P out for evaluation. Splitting first keeps adjacent raw samples together. I do not reuse the original P-10 model.'),
        el('p', {}, 'The upstream data used test extrema for scaling and has known normalization issues. P-10 and P-14 share identical test values with different annotations. I keep them in the same split. Try excluding P-14 in the comparison. These limitations rule out operational claims.'),
        el('p', {}, 'The archive has 73,729 test readings and 260 fewer predictions per channel. That leaves 66,709 predictions, exactly the count in the paper. My 50-sample windows need 49 earlier readings on each channel, leaving 72,406 eligible endpoints. The protocols differ.'),
        el('div', { class: 'lab-actions' },
            el('a', { href: 'https://github.com/romandidomizio/romandidomizio.github.io/blob/64b8ae1e8ffdc0faf1089d53d7e99f3e5dd21fe4/_tools/research/PROTOCOL.md' }, 'Frozen study protocol'),
            el('a', { href: 'https://github.com/romandidomizio/romandidomizio.github.io/blob/64b8ae1e8ffdc0faf1089d53d7e99f3e5dd21fe4/_tools/research/test_public.py' }, 'Check the published scores'),
            el('a', { href: '/curiosity.html' }, 'Curiosity case study'),
            el('a', { href: '/data/research/manifest.json' }, 'Data manifest'),
            el('a', { href: '/data/research/calibration.json' }, 'Frozen cutoffs'),
            el('a', { href: '/data/research/results.json' }, 'All metrics'),
            el('a', { href: 'https://arxiv.org/abs/1802.04431' }, 'Research paper')));
    host.replaceChildren(el('div', { class: 'lab-controls' }, el('label', {}, 'Protocol', experiment),
        el('label', {}, 'Recorded example · End sample', picker)), desc, view, presets, timeline, traceHost, method,
        el('div', { class: 'lab-actions' }, save, reset, share),
        el('p', { class: 'lab-muted' }, 'The replay file includes the recorded case, your selected rule and any practice decision.'), metrics);
    function draw() {
        plot(chart, caption, { first: c.start, bin: c.bin, values: c.means, title: c.channel + ' normalized, adaptive scale' });
    }
    function url() {
        const link = new URL('/telemetry.html?mode=extended', location.href);
        link.searchParams.set('case', c.id);
        return link.href;
    }
    function route() {
        const key = policy.value;
        const decision = coordinate(c.checks, key === 'missing' ? null : c.evidence, key === 'missing' ? 'workflow' : key);
        checkTable.replaceChildren(table('Scores use different scales', ['Check','Score / cutoff','Flag'],
            c.checks.map(v => [names[v.id], el('span', {}, score(v.score), el('br'),
                el('span', { class: 'hm-sr-only' }, 'Cutoff '), (v.operator === '>=' ? '≥' : '>') + ' ' + score(v.cutoff)),
                checkEnabled(v.id, key) ? v.flag ? 'Yes' : 'No' : 'Excluded'])));
        verdict.textContent = 'Route · ' + ({ alert: 'Issue an alert', review: 'Ask a person', clear: 'Clear automatically' })[decision.route];
        rationaleText.textContent = rationale[decision.reason];
        const change = key === 'workflow' ?
            `Full workflow → ${c.route}. ${fullRule}` :
            `${methods[policy.selectedIndex][2]}. Full workflow → ${c.route}. Changed rule → ${decision.route}. Only this replay changes.`;
        if (comparison.textContent !== change) comparison.textContent = change;
        const answer = action ? (action === 'review' ? 'You deferred the decision. ' :
            (action === 'alert') === Boolean(c.label) ? 'Your choice matches. ' : 'Your choice differs. ') +
            `Endpoint ${fmt(c.end)} is ${c.label ? 'marked' : 'unmarked'}. Practice only.` : '';
        if (outcome.textContent !== answer) outcome.textContent = answer;
        for (const b of choice.children) b.setAttribute('aria-pressed', String(b.dataset.action === action));
        summary.replaceChildren(el('p', {}, 'The third neighbor is ' + score(c.evidence.distance) +
            ' away. The limit is ' + score(c.evidence.limit) + ', the 95th percentile on reserved development data.'),
            table('Original training references', ['Source','End','Distance','Label'], c.evidence.neighbors.map(n =>
                [n.channel,fmt(n.end),score(n.distance),n.label == null ? 'Unlabeled' : n.label ? 'Marked' : 'Outside'])));
        if (key === 'missing') summary.replaceChildren(el('p', {}, 'No references. Restore the full workflow to recover.'));
        if (key === 'withoutEvidence') summary.prepend(el('p', {}, 'These references are excluded from the changed rule.'));
        inspect(...trace(c,decision,key,action));
        return decision;
    }
    for (const [id,text] of [['alert','Flag'],['clear','Clear'],['review','Defer']]) {
        const b = el('button', { type: 'button', 'data-action': id }, text);
        b.addEventListener('click', () => {
            action = id;
            route();
            labStep();
            outcome.scrollIntoView({ block: 'nearest', behavior: 'instant' });
            keepInView(b);
        });
        choice.append(b);
    }
    function display(example, navigate = true, focus = false) {
        c = example;
        action = null;
        stop?.();
        policy.value = 'workflow';
        evidence.open = false;
        const exp = results.experiments.find(e => e.id === c.experiment);
        if (active !== exp) {
            experiment.value = exp.id;
            active = exp;
            desc.textContent = exp.id === 'supervised' ?
                'I kept all six C and P channels out of fitting and calibration. I score the final sample to test transfer across channels. The archive can’t establish whether the same incident affected other channels.' :
                'I use each channel’s earlier unlabeled stream as its reference. I apply the frozen cutoffs to the separate test stream and score only the final sample.';
            picker.replaceChildren(...cases.cases.filter(x => x.experiment === exp.id)
                .map(x => el('option', { value: x.id }, x.channel + ' · ' + fmt(x.end))));
            presets.replaceChildren();
            const used = new Set();
            for (const [tag, title] of [['counterpart','P-10 at 4,635'],['one-flag','Disagreement'],['shared-error','Shared error'],
                ['insufficient-evidence','Weak evidence'],['positive-neighbor','Conflicting reference'],['missed','Missed interval']]) {
                const dest = cases.cases.find(r => r.experiment === exp.id && r.tags.includes(tag) &&
                    !used.has(r.id) && (tag !== 'shared-error' || r.route !== 'review'));
                if (!dest) continue;
                used.add(dest.id);
                const b = el('button', { type: 'button' }, title);
                b.addEventListener('click', () => display(dest, true, true));
                presets.append(b);
            }
        }
        picker.value = c.id;
        header.textContent = `${c.channel} · Would you trust the route at ${fmt(c.end)}?`;
        readings.replaceChildren(el('summary', {}, 'Read the plotted values'),
            table(`Normalized means by sample offset from ${fmt(c.start)}`, ['Bin', 'Mean'],
                c.means.map((v, i) => [`${i * c.bin}–${(i + 1) * c.bin - 1}`, v.toFixed(5)])));
        evidence.replaceChildren(evidence.querySelector('summary'), summary);
        const stream = streamPanel(c, results);
        timeline.replaceChildren(stream.node);
        stop = stream.stop;
        metrics.replaceChildren(renderMetrics(exp, c.channel, id => display(bank.get(id), true, true)));
        draw();
        route();
        if (navigate) writeHistory(true, url());
        if (focus) {
            header.focus({ preventScroll: true });
            header.scrollIntoView({ block: 'start', behavior: 'instant' });
        }
    }
    experiment.addEventListener('change', () => display(cases.cases.find(x =>
        x.experiment === experiment.value && x.tags.includes('counterpart'))));
    picker.addEventListener('change', () => display(bank.get(picker.value)));
    policy.addEventListener('change', () => {
        action = null;
        route();
        policyResult.scrollIntoView({ block: 'nearest', behavior: 'instant' });
        keepInView(policy);
    });
    reset.addEventListener('click', () => {
        readings.open = false;
        display(defaultCase, true, true);
    });
    save.addEventListener('click', () => download(c.id + '.json', {
        schema: 'msl-replay/1', protocol: results.protocol, protocolHash: results.protocolSha256,
        origin: 'Recorded MSL research scores', execution: 'Local routing on a fixed case',
        scope: 'The example records the full workflow. The result uses your selected rule.',
        example: c, policy: policy.value, result: route(), practiceAction: action,
        limitation: 'No physical diagnosis. Detector scores from offline evaluation. Choices are outside research totals.'
    }));
    copyLink(share,url);
    display(c,false);
    const watch = new ResizeObserver(draw);
    watch.observe(chart);
    return () => { stop?.(); watch.disconnect(); host.replaceChildren(); };
}
