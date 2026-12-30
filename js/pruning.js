import { byId as get, el, fmt, table, download, keepInView, labStep } from './lab-ui.js';
import { enableLabHeader } from './history.js';
import { compare, sow } from './pruning-engine.js';

const player = side => side ? 'North' : 'South';
const points = score => score > 0 ? '+' + score : String(score);
const position = get('position');
const depth = get('depth');
const list = new Intl.ListFormat('en-US');
let run;

function displayBoard({ board, full }) {
    const top = board.pits.slice(7, 13);
    const bottom = board.pits.slice(0, 6);
    const mover = player(board.side);
    const counts = (pits, side) => {
        const nodes = pits.map((n, i) => el('b', {
            class: board.side === side && full.pit === i + 1 ? 'chosen' : null
        }, n));
        return el('div', { class: 'pit-row' }, side ? nodes.reverse() : nodes);
    };
    const bank = side => el('div', { class: 'bank' },
        el('span', {}, player(side)), el('b', {}, board.pits[6 + side * 7]));
    get('board').replaceChildren(bank(1), counts(top, 1), counts(bottom, 0), bank(0));
    get('board').setAttribute('aria-label',
        `South pits 1 through 6 contain ${bottom.join(', ')} stones, with ${board.pits[6]} banked. ` +
        `North has ${top.join(', ')} stones, with ${board.pits[13]} banked. ${mover} pit ${full.pit} is selected.`);
    const selected = position.selectedOptions[0];
    get('position-title').textContent = selected.dataset.heading || selected.textContent;
    get('turn').textContent = mover + ' to move';
    const score = full.value;
    const gap = Math.abs(score);
    const lead = score ? `${player(score < 0)} leads by ${gap} banked stone${gap === 1 ? '' : 's'}` : 'The banks are level';
    get('score').textContent = `Score ${points(score)} · ${lead} at the search limit.`;
}

function explain({ pruned, full, moves, board }) {
    const cut = pruned.firstCut;
    get('setup').textContent = 'Starting from four stones per pit, South first. ' + (moves.length ?
        'Play these local pit numbers in turn, keeping any extra turns. ' + moves.join(' → ') + '.' :
        'No moves have been made.');
    if (cut) {
        let state = board;
        const path = cut.path.map(pit => {
            const action = player(state.side) + ' ' + pit;
            state = sow(state, pit);
            return action;
        });
        const bound = cut.side ? 'at most' : 'at least';
        const prior = cut.side ? 'at least' : 'at most';
        get('cut').textContent = `Follow ${path.join(' → ')}. ${player(cut.side)} can play pit ${cut.pit} ` +
            `and force a score of ${bound} ${points(cut.value)}. ${player(1 - cut.side)} already has an option worth ` +
            `${prior} ${points(cut.boundary)}. Skip ${player(cut.side)}’s remaining ` +
            `${cut.skipped.length === 1 ? 'pit' : 'pits'} ${cut.skipped.join(', ')} on this branch.`;
    } else {
        get('cut').textContent = 'No move was skipped. At a depth of one each legal move goes straight to scoring.';
    }
    get('move-counts').replaceChildren(table('Visits below each legal opening move',
        ['Pit', 'Minimax', 'Alpha-beta', 'Score'], full.moves.map(({ pit, visits, value }, i) =>
            [pit, fmt(visits), fmt(pruned.moves[i].visits), points(value)])));
    get('leaves').textContent = `Minimax scored ${fmt(full.leaves)} leaves. Alpha-beta scored ${fmt(pruned.leaves)}. ` +
        (pruned.cutoffs ? `A cutoff skipped one or more moves at ${fmt(pruned.cutoffs)} ` +
            `position${pruned.cutoffs === 1 ? '' : 's'}.` : 'Neither search skipped any moves.');
}

function render(order, previous) {
    const current = compare({ position: position.value, depth: Number(depth.value), order });
    const { full, pruned, skipped, board } = current;
    const forward = order === 'ascending';
    const ties = full.moves.filter(move => move.value === full.value);
    get('order').textContent = 'Both sides try pits ' + (forward ? '1 to 6.' : '6 to 1.');
    get('full-count').textContent = fmt(full.visits);
    get('pruned-count').textContent = fmt(pruned.visits);
    get('short-bar').setAttribute('width', (1000 * pruned.visits / full.visits).toFixed(2));
    const choice = player(board.side) + '’s pit ' + full.pit;
    const result = skipped ? `Pruning saves ${fmt(skipped)} visits.` : 'Every move needs a score. No visits saved.';
    get('result').textContent = `Both pick ${choice} with a score of ${points(full.value)}. ${result}`;
    get('outcome').textContent = (previous ?
        `Alpha-beta visits went from ${fmt(previous.pruned.visits)} to ${fmt(pruned.visits)}. ` : '') +
        (ties.length > 1 ? `Pits ${list.format(ties.map(move => String(move.pit)))} tie. Both searches keep the first.` :
            previous ? 'Reversing the order preserved the move and score.' :
            'What if both searches tried the pits in reverse order?');
    displayBoard(current);
    explain(current);
    get('see-results').textContent = `Compare visits (${fmt(full.visits)} vs. ${fmt(pruned.visits)}) ↑`;
    get('try-next').textContent = current.config.depth === 1 ?
        'Look ahead two moves to see the first cutoff.' :
        current.config.position === 'opening' && current.config.depth === 5 ?
            'Reverse the order to see why the choice can change with the same score.' :
            'Try the opening at five moves to see a tie, or just one move to see when pruning saves nothing.';
    if (run) {
        get('comparison-status').textContent = `${get('order').textContent} Minimax visited ${fmt(full.visits)} ` +
            `positions and alpha-beta visited ${fmt(pruned.visits)}. ${get('result').textContent}` +
            (ties.length > 1 ? ' ' + get('outcome').textContent : '');
    }
    run = current;
}

function reset() {
    position.value = 'reply';
    depth.value = '5';
    render('ascending');
}

function act(fn) {
    return event => {
        fn();
        keepInView(event.currentTarget);
        labStep();
    };
}

reset();
for (const id of ['settings', 'change-order', 'see-results', 'try-next', 'first-cut', 'breakdown', 'save']) get(id).hidden = false;
get('reverse').addEventListener('click', act(() => render(
    run.config.order === 'ascending' ? 'descending' : 'ascending', run)));
for (const select of [position, depth]) {
    select.addEventListener('change', act(() => render(run.config.order)));
}
get('reset').addEventListener('click', () => {
    reset();
    get('first-cut').open = get('breakdown').open = false;
    keepInView(get('reset'));
});
get('save').addEventListener('click', () => download('mancala-comparison.json', run));
enableLabHeader();
