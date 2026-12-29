import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createWorkflow } from '../js/telemetry-engine.js';
import { evaluate, overlap } from '../js/telemetry-evaluation.js';

const data = JSON.parse(readFileSync(new URL('../data/curiosity.json', import.meta.url)));
const run = createWorkflow(data);
const rows = run(data.defaultVotes);

test('P-10 label boundaries use any overlap, including both endpoints', () => {
    assert.deepEqual([4540,4541,4580,4590,4715,4720,4721].map(overlap), [0,1,40,50,6,1,0]);
    assert.equal(rows.filter(r => overlap(r.start)).length, 7);
});

test('the notebook cutoff gives seven hits and one false alert', () => {
    const { solo, pair } = evaluate(rows);
    assert.deepEqual(solo, { hits: 7, falseAlerts: 1, misses: 0, pending: 0, pendingPositive: 0 });
    assert.deepEqual(pair, { hits: 4, falseAlerts: 0, misses: 0, pending: 4, pendingPositive: 3 });
    assert.deepEqual(rows.filter(r => r.route === 'review').map(r => r.start), [3550,4625,4630,4635]);
});

test('a threshold includes ties and never gives the reviewer the detector score as input', () => {
    const sample = votes => run(votes).find(r => r.start === 3550);
    assert.equal(sample(34).route, 'review');
    assert.equal(sample(35).route, 'clear');
    assert.equal(sample(34).reviewer.score, sample(35).reviewer.score);
    assert.equal(run(100).find(r => r.start === 4715).route, 'review');
    for (const bad of [-1, 0, 3.2, 201, NaN, '31']) assert.throws(() => run(bad), RangeError);
});

test('all 200 settings conserve annotated windows and only disagreements request evidence', () => {
    for (let v = 1; v <= 200; v++) {
        const results = run(v);
        for (const {start, detector, reviewer, route} of results) {
            const conflict = reviewer.decision !== detector.decision;
            assert.equal(route === 'review', conflict);
            assert.equal(Boolean(reviewer.examples), conflict);
            if (conflict) {
                assert.equal(reviewer.examples.length, 3);
                const starts = [start];
                for (const item of reviewer.examples) {
                    assert.ok(starts.every(i => Math.abs(i - item.start) >= 50));
                    assert.ok(data.reference.some(([i, label]) => i === item.start && label === item.label));
                    starts.push(item.start);
                }
            }
        }
        for (const entry of Object.values(evaluate(results))) {
            assert.equal(entry.hits + entry.misses + entry.pendingPositive, 7);
        }
    }
});

test('tied neighbors favor the earliest disjoint windows even in reverse order', () => {
    const query = data.windows.find(([start]) => start === 3550)[1];
    // 3,460 overlaps the first pick. 3,505 overlaps the query.
    const tied = new Set([3450, 3460, 3500, 3505, 3600]);
    const reference = data.reference.map(([start, label, x]) => [start, label, tied.has(start) ? query : x])
        .sort(([a], [b]) => b - a);
    const match = createWorkflow({ ...data, reference })(31).find(row => row.start === 3550);
    assert.deepEqual(match.reviewer.examples.map(n => [n.start, n.distance]), [[3450, 0], [3500, 0], [3600, 0]]);
});

test('human decisions only resolve queued windows', () => {
    const choices = new Map([[3550, 'clear'], [4625, 'alert'], [4580, 'clear']]);
    const { human, pair } = evaluate(rows, choices);
    assert.equal(human.hits, 5);
    assert.equal(human.pending, 2);
    assert.equal(pair.pending, 4);
    assert.equal(human.misses, 0);
});

test('invalid input cannot silently clear an alert, and model agreement can be wrong', () => {
    const invalid = new Map([[4625, 'not-a-decision']]);
    assert.equal(evaluate(rows, invalid).human.pending, 4);
    assert.equal(evaluate(run(117)).pair.misses, 1);
});

test('corrupt model input fails closed', () => {
    assert.throws(() => createWorkflow({ ...data, windows: data.windows.slice(1) }));
    assert.throws(() => createWorkflow({ ...data, trees: Array(200).fill([23, 1, 0, 1]) }));
});

if (process.env.PYTHON_REFERENCE) {
    test('all browser decisions match scikit-learn', () => {
        const expected = JSON.parse(readFileSync(process.env.PYTHON_REFERENCE));
        assert.equal(rows.length, expected.length);
        rows.forEach((r,i) => {
            const e = expected[i];
            assert.equal(r.start, e.start);
            assert.equal(r.detector.votes, e.votes);
            assert.ok(Math.abs(r.reviewer.score - e.review) < 1e-8);
            assert.equal(Number(overlap(r.start) > 0), e.label);
        });
    });
}
