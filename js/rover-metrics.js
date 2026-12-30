import { el, fmt, rate, table, keepInView } from './lab-ui.js';
import { referenceEffect } from './rover-protocol.js';

const value = n => n == null ? '–' : fmt(Number(n.toFixed(3)));
const ratio = n => n == null ? '–' : rate(n);
const measures = [
    ['Precision', m => ratio(m.precision)], ['Alert recall', m => ratio(m.recall)],
    ['F1', m => value(m.f1)], ['Average precision', m => value(m.ap)],
    ['AP channels', m => fmt(m.apChannels)],
    ['True alerts', m => fmt(m.tp)], ['False alerts', m => fmt(m.fp)],
    ['Correct clears', m => fmt(m.tn)], ['Missed endpoints', m => fmt(m.fn)],
    ['Pending (marked)', m => fmt(m.pending) + ' (' + fmt(m.pendingPositive) + ')'],
    ['Review workload', m => ratio(m.workload)], ['Review episodes', m => fmt(m.reviewEpisodes)],
    ['Alert episodes', m => fmt(m.alertEpisodes)], ['Unmatched episodes', m => fmt(m.falseEpisodes)],
    ['Unmatched per 1,000', m => value(m.falsePer1000)],
    ['Intervals detected', m => m.detected + ' / ' + m.events], ['Intervals missed', m => m.missed],
    ['Median matched delay (samples)', m => value(m.medianDelay)],
    ['Eligible endpoints', m => fmt(m.eligible)], ['Marked endpoints', m => fmt(m.positive)]
];

// The full method names and descriptions accompany the comparison table.
const menu = {
    workflow: 'Workflow', statistical: 'Level', temporal: 'Change',
    isolation: 'Isolation', logistic: 'Logistic', forest: 'Forest',
    svm: 'RBF SVM', boosting: 'Boosting', dummy: 'Dummy',
    withoutEvidence: 'Bypass', withoutStatistical: 'Skip level',
    withoutTemporal: 'Skip change', withoutLearned: 'Skip model'
};
function methodSelector(experiment, id) {
    const options = experiment.methods.map(m => el('option', { value: m.id, selected: m.id === id }, menu[m.id] ?? m.name));
    return el('select', {}, options);
}

export function renderMetrics(exp, selected, replay) {
    const controls = el('div', { class: 'lab-controls' });
    const summary = el('p', { class: 'lab-note', role: 'status', 'aria-atomic': 'true' });
    const view = el('div', { class: 'lab-scoreboard' });
    const effect = el('button', { type: 'button', class: 'lab-link' }, 'What did the references change?');
    const a = methodSelector(exp, 'workflow');
    const b = methodSelector(exp, exp.id === 'published' ? 'isolation' : 'forest');
    const channel = el('select', {}, el('option', { value: 'all' }, 'All channels'),
        el('option', { value: 'omit' }, 'Omit P-14'),
        exp.channels.map(c => el('option', { value: c.id }, c.id)));
    controls.append(el('label', {}, 'Population', channel), el('label', {}, 'First method', a), el('label', {}, 'Compare with', b));
    const methods = new Map(exp.methods.map(m => [m.id,m]));
    function draw() {
        const item = exp.channels.find(c => c.id === channel.value);
        const excluded = channel.value === 'omit';
        const metrics = item ? item.metrics : excluded ? exp.sensitivity.overall : exp.overall;
        const all = [a.value, b.value].filter((v, i, arr) => i === arr.indexOf(v));
        const m = metrics[a.value];
        let message = `${methods.get(a.value).name} detected ${m.detected} of ${m.events} intervals, produced ${m.falseEpisodes} unmatched alert episodes and sent ${fmt(m.pending)} of ${fmt(m.eligible)} endpoints to review.`;
        if (all.includes('workflow') && all.includes('withoutEvidence')) {
            const { reviews, marked } = referenceEffect(metrics);
            const status = reviews ?
                `Checking the references moved ${fmt(reviews)} automatic ${reviews === 1 ? 'clear' : 'clears'} to review. ` +
                `${fmt(marked)} of those endpoints fell inside a labeled interval.` :
                'Checking the references changed no routes.';
            message = status + ` Both methods alerted on ${fmt(m.tp + m.fp)} of ${fmt(m.eligible)} eligible endpoints.`;
        }
        if (summary.textContent !== message) summary.textContent = message;
        view.replaceChildren(...all.map(id => el('p', { class: 'lab-muted' }, el('strong', {}, methods.get(id).name + '. '),
            methods.get(id).description)),
            table(exp.title + ' · ' + (item ? item.id : excluded ? 'All except duplicate P-14' : 'All evaluation channels'),
                ['Measure', ...all.map(id => methods.get(id).name)],
                measures.map(([name, read]) => [name, ...all.map(id => read(metrics[id]))])));
        if (channel.value === 'all') {
            const dispersion = el('details', {}, el('summary', {}, 'How much do the channels vary?'));
            for (const id of all) {
                const variation = exp.variation[id];
                const rows = [
                    ['Precision', 'precision'], ['Recall', 'recall'], ['F1', 'f1'], ['Average precision', 'ap'],
                    ['Unmatched / 1,000', 'falsePer1000'], ['Delay', 'medianDelay'], ['Review fraction', 'workload']
                ].map(([name, key]) => {
                    const v = variation[key];
                    return [name, value(v?.minimum), value(v?.median), value(v?.maximum), v?.n ?? 0];
                });
                dispersion.append(table(methods.get(id).name + ' · Fractions, episode rates and sample delays',
                    ['Channel metric','Min','Median','Max','Channels'], rows));
            }
            view.append(dispersion);
        }
        const timeline = el('details', {}, el('summary', {}, 'Inspect matching and missed intervals'),
            el('p', {}, 'Select an interval to inspect the full workflow’s first matching onset or the midpoint of a miss. Delay is measured from the start of the interval. A dash marks a miss.'));
        const intervalRows = [];
        for (const c of exp.channels.filter(c => (!item || c === item) && (!excluded || c.id !== 'P-14'))) {
            c.intervals.forEach((i, n) => {
                const button = el('button', { type: 'button', class: 'lab-link' }, c.id + ' · ' + fmt(i.start) + '–' + fmt(i.end));
                button.addEventListener('click', () => replay(i.case));
                intervalRows.push([button, i.kind, ...all.map(id => value(c.metrics[id].delays[n]))]);
            });
        }
        timeline.append(table('Delay in samples', ['Interval', 'Class', ...all.map(id => methods.get(id).name)], intervalRows));
        view.append(timeline, el('details', {}, el('summary', {}, 'Compare all methods on this selection'),
            table('Identical eligible inputs · ' + exp.title, ['Method','Precision','Recall','F1','AP','Intervals','Unmatched / 1,000','Review'],
                exp.methods.map(({ id, name }) => {
                    const z = metrics[id];
                    return [name, ratio(z.precision), ratio(z.recall), value(z.f1), value(z.ap), z.detected + '/' + z.events, value(z.falsePer1000), ratio(z.workload)];
                }))));
    }
    for (const node of [channel,a,b]) node.addEventListener('change', draw);
    draw();
    const same = el('button', { type: 'button', class: 'lab-link' }, 'Use example channel ' + selected);
    same.addEventListener('click', () => { channel.value = selected; draw(); });
    effect.addEventListener('click', () => {
        a.value = 'workflow';
        b.value = 'withoutEvidence';
        draw();
        summary.scrollIntoView({ block: 'nearest', behavior: 'instant' });
        keepInView(effect);
    });
    return el('section', { class: 'lab-section' }, el('h2', {}, 'Compare the same endpoints'),
        el('p', {}, 'All results below come from the fixed evaluation. A dash means the quantity is undefined. For example, a routing decision has no ranked score.'),
        controls, el('div', { class: 'lab-actions' }, same, effect), summary, ...(exp.id === 'supervised' ? [el('p', { class: 'lab-muted' },
            'Across all six held-out channels the seeded random baseline detected all nine intervals. It produced ' +
            fmt(exp.overall.dummy.falseEpisodes) + ' unmatched episodes. Check workload and false alerts alongside interval coverage.')] : []), view,
        el('details', {}, el('summary', {}, 'How I count alerts, delays and workload'),
            el('p', {}, 'Each prediction covers the last sample of a 50-reading trailing window. The first 49 samples in each stream are unscored. I count only alerted endpoints, even when an alert lands in a long interval.'),
            el('p', {}, 'A run of consecutive alerts is one episode. Only its first sample can match, and only inside an interval that has no earlier match. Early and repeated episodes count as unmatched. I divide that count by eligible endpoints and multiply by 1,000.'),
            el('p', {}, 'Precision is the marked fraction of direct alerts. Recall uses every marked endpoint, including pending ones. F1 divides twice the true alerts by the sum of actual marked endpoints and direct alerts. Automatic clear and alert counts exclude pending cases. Review workload is pending divided by eligible.'),
            el('p', {}, 'Average precision (AP) sums precision weighted by each increase in recall. I average defined AP values across channels. Other totals pool the counts. Adjacent windows share readings. The spread describes channels, without assuming independent observations.'),
            el('p', {}, 'Detection delay counts samples from the start of a marked interval to a matched episode. Misses are separate. The original sample times are irregular and anonymous.')));
}
