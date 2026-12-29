// Compact positions reached from the standard four-stone opening. South
// moves first. A pit number is local to whichever player has the turn.
export const setups = Object.freeze({
    opening: Object.freeze([]),
    reply: Object.freeze([3, 6, 1]),
    capture: Object.freeze([2, 4, 6, 2, 1, 1, 5, 4, 3, 5, 2, 2, 4, 2])
});

function empty(pits, bank) {
    for (let i = bank - 6; i < bank; i++) if (pits[i]) return false;
    return true;
}

// Slots 0..5 feed the south store (6). Slots 7..12 feed the north store (13).
export function sow(position, pit) {
    const { pits: original, side } = position;
    if (!Array.isArray(original) || original.length !== 14 || ![0, 1].includes(side) ||
        !Array.from(original).every(x => Number.isInteger(x) && x >= 0 && x <= 48) ||
        original.reduce((a, b) => a + b, 0) !== 48 || empty(original, 6) || empty(original, 13) ||
        !Number.isInteger(pit) || pit < 1 || pit > 6 || !original[side * 7 + pit - 1]) {
        throw new Error('Choose a nonempty pit on the side to move.');
    }
    return advance(original, side, pit);
}

function advance(original, side, pit) {
    const pits = original.slice();
    const bank = 6 + side * 7;
    let last = side * 7 + pit - 1;
    let stones = pits[last];
    pits[last] = 0;
    while (stones) {
        last = (last + 1) % 14;
        if (last === (side === 0 ? 13 : 6)) continue;
        pits[last]++;
        stones--;
    }
    const opposite = 12 - last;
    if (last >= bank - 6 && last < bank && pits[last] === 1 && pits[opposite]) {
        pits[bank] += pits[opposite] + 1;
        pits[opposite] = pits[last] = 0;
    }
    const done = empty(pits, 6) || empty(pits, 13);
    if (done) {
        for (const store of [6, 13]) {
            for (let i = store - 6; i < store; i++) {
                pits[store] += pits[i];
                pits[i] = 0;
            }
        }
    }
    return { pits, side: last === bank ? side : 1 - side, done };
}

function search(position, depth, order, pruning) {
    const root = [];
    const path = [];
    let visits = 0, leaves = 0, cutoffs = 0, firstCut = null;
    function score({ pits, side, done }, remaining, alpha, beta) {
        visits++;
        if (done || remaining === 0) {
            leaves++;
            return pits[6] - pits[13];
        }
        const maximize = side === 0;
        let best = maximize ? -Infinity : Infinity;
        for (let i = 0; i < order.length; i++) {
            const pit = order[i];
            if (!pits[side * 7 + pit - 1]) continue;
            const before = visits;
            path.push(pit);
            const child = score(advance(pits, side, pit), remaining - 1, alpha, beta);
            path.pop();
            if (remaining === depth) root.push({ pit, visits: visits - before, value: child });
            best = maximize ? Math.max(best, child) : Math.min(best, child);
            if (!pruning) continue;
            if (maximize) alpha = Math.max(alpha, best);
            else beta = Math.min(beta, best);
            if (alpha >= beta) {
                // Count only cuts that skip at least one legal sibling.
                const skipped = order.slice(i + 1).filter(p => pits[side * 7 + p - 1]);
                if (skipped.length) {
                    cutoffs++;
                    firstCut ??= { path: [...path], side, pit, skipped, value: best,
                        boundary: maximize ? beta : alpha };
                }
                break;
            }
        }
        return best;
    }
    const value = score(position, depth, -Infinity, Infinity);
    // A later branch that only ties a bound cannot replace the earlier move.
    // The exhaustive run supplies the exact scores for the per-move table.
    const pit = root.find(move => move.value === value).pit;
    return { pit, value, visits, leaves, cutoffs, firstCut,
        moves: root.map(move => pruning ? { pit: move.pit, visits: move.visits } : move) };
}

export function compare(config) {
    if (!config || Object.getPrototypeOf(config) !== Object.prototype ||
        Object.keys(config).sort().join() !== 'depth,order,position' ||
        typeof config.position !== 'string' || !Object.hasOwn(setups, config.position) ||
        !Number.isInteger(config.depth) || config.depth < 1 || config.depth > 5 ||
        !['ascending', 'descending'].includes(config.order)) {
        throw new Error('Choose a listed position, a move order and a depth from 1 to 5.');
    }
    const start = { pits: [4, 4, 4, 4, 4, 4, 0, 4, 4, 4, 4, 4, 4, 0], side: 0, done: false };
    const moves = setups[config.position];
    const board = moves.reduce(sow, start);
    const order = [1, 2, 3, 4, 5, 6];
    if (config.order === 'descending') order.reverse();
    const full = search(board, config.depth, order, false);
    const pruned = search(board, config.depth, order, true);
    if (full.pit !== pruned.pit || full.value !== pruned.value || pruned.visits > full.visits) {
        throw new Error('The searches disagree. The comparison is unavailable.');
    }
    return {
        schema: 'pit-search/1', origin: 'Independent Mancala experiment · Constructed positions',
        execution: 'Local minimax and alpha-beta search', config: { ...config }, moves, board, full, pruned,
        skipped: full.visits - pruned.visits,
        units: 'Node visits include the root, every leaf and repeated positions. The score is south minus north in banked stones.',
        limits: 'One sow per depth step. First tied move in the selected order. Scores at the horizon are estimates. Visit counts are neither win rates nor elapsed times.'
    };
}
