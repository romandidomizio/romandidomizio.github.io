import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compare, setups, sow } from '../js/pruning-engine.js';

const base = { position: 'reply', order: 'ascending', depth: 5 };

test('five moves from the same position give the same score with different search work', () => {
    // Independent exhaustive and alpha-beta counts for the constructed examples.
    for (const [position, pit, score, all, forward, reverse] of [
        ['reply', 5, 5, 3382, [914, 610, 188], [283, 183, 60]],
        ['capture', 6, -14, 2325, [970, 646, 167], [219, 122, 57]]
    ]) {
        for (const [order, expected] of [['ascending', forward], ['descending', reverse]]) {
            const { full, pruned, skipped } = compare({ position, depth: 5, order });
            assert.deepEqual([full.pit, full.value, full.visits], [pit, score, all]);
            assert.deepEqual([pruned.visits, pruned.leaves, pruned.cutoffs], expected);
            assert.equal(skipped, all - expected[0]);
        }
    }
});

test('the opening has a tie. Reversing the order changes which best move is first', () => {
    for (const [order, pit, count] of [['ascending', 3, 1042], ['descending', 6, 688]]) {
        const { full, pruned } = compare({ position: 'opening', depth: 5, order });
        assert.deepEqual([full.pit, full.value, full.visits, pruned.visits], [pit, 2, 5859, count]);
        assert.equal(full.moves.filter(move => move.value === 2).length, 2);
    }
    const { full, pruned } = compare({ ...base, position: 'opening', depth: 2 });
    assert.deepEqual([full.visits, pruned.visits], [42, 24]);
    assert.deepEqual(pruned.firstCut, {
        path: [2], side: 1, pit: 3, skipped: [4, 5, 6], value: -1, boundary: -1
    });
});

test('every supported comparison agrees including the depth-one no-savings case', () => {
    for (const position of Object.keys(setups)) {
        for (const order of ['ascending', 'descending']) {
            for (let depth = 1; depth <= 5; depth++) {
                const result = compare({ position, depth, order });
                const { full, pruned } = result;
                assert.deepEqual([pruned.pit, pruned.value], [full.pit, full.value]);
                assert.ok(pruned.visits <= full.visits);
                for (const run of [full, pruned]) {
                    assert.equal(run.moves.reduce((sum, move) => sum + move.visits, 1), run.visits);
                }
                if (depth === 1) {
                    assert.equal(result.skipped, 0);
                    assert.equal(pruned.firstCut, null);
                }
                assert.deepEqual(compare(JSON.parse(JSON.stringify(result)).config), result);
            }
        }
    }
});

test('bank turns, captures across the opponent bank and a swept ending preserve stones', () => {
    const start = compare({ ...base, position: 'opening' }).board;
    const again = sow(start, 3);
    assert.equal(again.side, 0);
    assert.equal(again.pits[6], 1);
    assert.equal(start.pits[6], 0);
    const before = compare({ ...base, position: 'capture' }).board;
    const capture = sow(before, 6);
    assert.equal(capture.pits[13], 19);
    assert.equal(capture.pits[6], 3);
    assert.equal(capture.pits[2] + capture.pits[10], 0);
    const end = sow({ pits: [0, 0, 0, 0, 0, 1, 22, 2, 1, 1, 1, 0, 0, 20], side: 0 }, 6);
    assert.equal(end.done, true);
    assert.deepEqual(end.pits, [0, 0, 0, 0, 0, 0, 23, 0, 0, 0, 0, 0, 0, 25]);
    assert.throws(() => sow(end, 1));
    assert.throws(() => sow(again, 3));
});

test('only bounded, named setups are supported', () => {
    for (const change of [{ depth: 0 }, { depth: 6 }, { depth: 3.5 }, { depth: '5' },
        { order: 'random' }, { position: 'constructor' }, { pits: [] }]) {
        assert.throws(() => compare({ ...base, ...change }));
    }
    assert.throws(() => compare(null));
});
