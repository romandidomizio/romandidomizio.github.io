import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkResearch, coordinate } from '../js/rover-protocol.js';

const read = name => JSON.parse(readFileSync(new URL('../data/research/' + name + '.json', import.meta.url)));
const results = read('results');
const cases = read('cases');
const scenarios = checkResearch(results, cases);

test('all fixed case scores reproduce both decisions and each component removal', () => {
    assert.equal(scenarios.size, 57);
    for (const c of scenarios.values()) {
        assert.equal(coordinate(c.checks, c.evidence).route, c.route);
        for (const [policy, outcome] of Object.entries(c.ablations)) {
            assert.equal(coordinate(c.checks, c.evidence, policy).route, outcome);
        }
        assert.equal(coordinate(c.checks, null).route, 'review');
    }
});

test('evidence can prevent an automatic clear, but cannot guarantee a correct decision', () => {
    const weak = scenarios.get('published-c-1-550');
    const misleading = scenarios.get('published-c-1-2155');
    for (const c of [weak, misleading]) {
        assert.equal(c.label, 1);
        assert(c.checks.every(x => !x.flag));
    }
    assert.deepEqual(weak.evidence.neighbors.map(n => n.distance <= weak.evidence.limit), [true, false, false]);
    assert.equal(coordinate(weak.checks, weak.evidence).reason, 'insufficient-evidence');
    assert.equal(coordinate(weak.checks, weak.evidence, 'withoutEvidence').route, 'clear');
    assert.equal(coordinate(misleading.checks, misleading.evidence).route, 'clear');
    assert.equal(coordinate(misleading.checks.slice(1), misleading.evidence).reason, 'invalid-check');
    assert.equal(coordinate(misleading.checks, { ...misleading.evidence, limit: NaN }).reason, 'missing-evidence');
    assert.throws(() => coordinate(weak.checks, weak.evidence, 'new-policy'));
});

test('the same P-10 positions yield different outcomes under separate fits', () => {
    const one = scenarios.get('published-p-10-4684');
    const two = scenarios.get('supervised-p-10-4684');
    assert.equal(one.start, 4635);
    assert.deepEqual(one.means, two.means);
    assert.equal(one.route, 'alert');
    assert.equal(two.route, 'review');
});

test('all 33 timelines account for every eligible endpoint including gaps', () => {
    for (const exp of results.experiments) {
        for (const channel of exp.channels) {
            const s = read('channels/' + exp.id + '-' + channel.id.toLowerCase());
            assert.equal(s.samples, channel.samples);
            assert.equal(s.samples, (s.means.length - 1) * s.bin + s.lastBin);
            let previous = 48;
            const totals = { alert: 0, clear: 0, review: 0 };
            for (const [start,end,route] of s.runs) {
                assert.equal(start, previous + 1);
                assert(end >= start);
                totals[route] += end - start + 1;
                previous = end;
            }
            assert.equal(previous, s.samples - 1);
            const m = channel.metrics.workflow;
            assert.deepEqual(totals, { alert: m.fp + m.tp, clear: m.tn + m.fn, review: m.pending });
        }
    }
});

test('no silent acceptance of mixed protocols or changed thresholds', () => {
    assert.throws(() => checkResearch(results, { ...cases, rulesSha256: 'v0' }));
    const corrupt = structuredClone(cases);
    corrupt.cases[0].checks[0].flag = !corrupt.cases[0].checks[0].flag;
    assert.throws(() => checkResearch(results, corrupt));
});
