import { el, table, rate } from './lab-ui.js';
const f = x => Number(x.toFixed(5));
const signed = x => (x > 0 ? '+' : '') + f(x);

export function explain(host, { api, metadata }, state) {
    const { start, votes } = state;
    const r = api.inspect(start, votes);
    const largest = r.features.toSorted((a, b) => Math.abs(b.deltaVotes) - Math.abs(a.deltaVotes))[0];
    const top = r.features.toSorted((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));
    const sum = top.reduce((s, row) => s + row.contribution, 0);
    const score = 1 / (1 + Math.exp(-r.logOdds));
    const pick = el('input', { type: 'number', min: 1, max: 200, required: true, value: 1 });
    const trace = el('div');
    const paths = el('details', {}, el('summary', {}, 'Follow one tree from root to vote'),
        el('label', {}, 'Tree number (1–200) ', pick), trace);
    function tree() {
        if (!pick.validity.valid) {
            trace.textContent = 'Enter a whole number between 1 and 200.';
            return;
        }
        const { tree } = api.inspect(start, votes, pick.valueAsNumber);
        trace.replaceChildren(el('ol', {}, tree.steps.map(s =>
            el('li', {}, `${s.name} · ${s.z} ${s.left ? '≤' : '>'} ${s.split} · Go ${s.left ? 'left' : 'right'}.`))),
        el('p', {}, `Leaf vote · ${tree.vote ? 'Flag' : 'Clear'}. This is just one of 200 trees.`));
    }
    pick.addEventListener('input', tree);
    tree();
    const method = el('details', {}, el('summary', {}, 'How I selected the forest'),
        el('p', {}, 'I compared four learned classifiers and a stratified dummy baseline on 242 validation windows. Average precision weights precision by increases in recall as the threshold changes. Precision at one cutoff counts how many flags are correct.'),
        table('Validation only · Original split', ['Classifier', 'Average precision', 'ROC AUC'],
            metadata.validation.map(m => [m.name, m.averagePrecision.toFixed(4), m.rocAuc.toFixed(4)])),
        el('p', {}, 'I maximized validation precision with recall of at least 80% and kept the smallest tied observed threshold. At 31 votes the selected model flagged seven of seven positive test windows from one event and one other window. Test precision was 7/8, or 87.5%.'),
        el('p', {}, `The closest training window by time here starts at ${r.overlap.trainStart} and shares ${r.overlap.count} samples. All ${metadata.overlap.distinctTest.toLocaleString('en-US')} distinct test samples occur in the training set. Retrieval excludes overlapping windows, but training already used them.`));
    host.replaceChildren(
        el('h3', {}, 'Logistic reviewer'),
        el('p', {}, `The intercept (${f(r.intercept)}) plus 23 contributions (${signed(sum)}) gives ${f(r.logOdds)} log odds. Applying 1 / (1 + exp(−log odds)) gives ${score.toPrecision(5)}. The reviewer clears scores below 0.5.`),
        el('p', { class: 'lab-note' }, `${top[0].name} has the largest absolute contribution here (${signed(top[0].contribution)}). Correlated features can reflect the same change twice. The scores describe model behavior. They cannot identify a physical cause.`),
        el('h3', {}, 'Random forest'),
        el('p', {}, largest.deltaVotes ?
            `Replacing just “${largest.name}” with its training mean changes the number of votes to flag from ${r.votes} to ${largest.votesAtMean}.` :
            'Setting any single feature to its training mean leaves the number of votes to flag unchanged.'),
        el('p', {}, 'I rerun the trees after each substitution. Some combinations of features are physically inconsistent. The importance column measures average impurity reduction during training across the forest. It does not assign credit for this decision.'),
        el('details', {}, el('summary', {}, 'See all 23 features'),
            table('Sorted by absolute logistic contribution', ['Feature', 'Value', 'Standardized', 'Weight', 'Log odds added', 'Global importance', 'Votes to flag at mean'],
                top.map(s => [s.name, f(s.value), f(s.z), f(s.weight), signed(s.contribution), rate(s.importance), s.votesAtMean]))),
        paths, method);
}
