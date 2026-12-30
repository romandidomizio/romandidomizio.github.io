import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const text = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const article = text('engineering.html').split('<main')[1].split('</main>')[0];
const trials = JSON.parse(text('data/benchmarks.json'));
const measurements = trials.measurements;

test('the dated demo lists the exact launch counts and measured distribution per browser', () => {
    assert.equal(trials.schema, 'verification-batches/1');
    assert.match(trials.origin, /Independent.*Fictional/);
    assert.match(trials.revision, /^[0-9a-f]{40}$/);
    assert.ok(article.includes('/tree/' + trials.revision));
    assert.ok(article.includes(`${trials.repeats * trials.runs} measured batches`));
    assert.equal(trials.unit, 'ms per batch');
    assert.deepEqual([trials.checks, trials.batch, trials.workers, trials.warmup, trials.runs, trials.repeats],
        [5, 32, 2, 2, 9, 3]);
    assert.equal(measurements.length, 2 * trials.repeats);
    for (const engine of ['Chromium','WebKit']) {
        const rows = measurements.filter(row => row.engine === engine.toLowerCase());
        assert.deepEqual(rows.map(r => r.launch), [1,2,3]);
        for (const row of rows) {
            assert.ok(row.setupMs >= 0 && Number.isFinite(row.setupMs));
            assert.ok(article.includes(engine + ' ' + row.version));
            for (const samples of [row.sequential,row.parallel]) {
                assert.equal(samples.length, trials.runs);
                assert.ok(samples.every(v => Number.isFinite(v) && v >= 0));
            }
        }
        const tableRow = article.split(`scope="row">${engine}</th>`)[1].split('</tr>')[0];
        const medians = [];
        const cells = ['sequential','parallel'].map(name => {
            const values = rows.flatMap(row => row[name]).sort((a,b) => a-b);
            const mid = values[Math.floor(values.length / 2)];
            medians.push(mid);
            return `<td>${mid} <span>${values[0]}–${values.at(-1)}</span></td>`;
        });
        assert.equal(tableRow, cells.join(''));
        assert.equal(article.includes('two-worker median was higher'), medians[1] > medians[0]);
    }
});

test('population, detections and queues stay within each experiment', () => {
    const {experiments} = JSON.parse(text('data/research/results.json'));
    for (const run of experiments) {
        const {workflow} = run.overall;
        const queue = n => n.toLocaleString('en-US');
        const statement = run.id === 'published' ?
            `${workflow.detected} of ${workflow.events} labeled intervals` : 'all nine intervals';
        if (run.id !== 'published') assert.deepEqual([workflow.detected,workflow.events], [9,9]);
        assert.ok(article.includes(`${statement} and queued ${queue(workflow.pending)} of ${queue(workflow.eligible)}`));
    }
});
