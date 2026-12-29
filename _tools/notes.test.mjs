import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createWorkflow} from '../js/telemetry-engine.js';
import {evaluate, overlap} from '../js/telemetry-evaluation.js';
import {reviewFinding, updateEvidence} from '../js/verification-engine.js';
import {createReport, reviseReport, signReport} from '../js/report-engine.js';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const fmt = number => number.toLocaleString('en-US');
const note = slug => read(slug + '.html').split('<article class="note-body">')[1].split('</article>')[0];

test('the two drawn windows are a real test/training pair and the counts use all test indices', () => {
    const text = note('rover-windows');
    const data = JSON.parse(read('data/curiosity.json'));
    const starts = data.reference.map(([s]) => s);
    const [testStart, trainStart] = text.match(/data-test-start="(\d+)" data-train-start="(\d+)"/).slice(1).map(Number);
    assert.ok(data.windows.some(([s]) => s === testStart));
    assert.ok(starts.includes(trainStart));
    assert.ok(!starts.includes(testStart));
    const positions = ([s]) => Array.from({length: data.window}, (_, i) => s + i);
    const testPositions = new Set(data.windows.flatMap(positions));
    const trainingPositions = new Set(data.reference.flatMap(positions));
    assert.ok(Array.from(testPositions).every(n => trainingPositions.has(n)));
    assert.ok(text.includes(fmt(testPositions.size) + ' distinct readings'));
    const smallest = Math.min(...data.windows.map(([s]) =>
        Math.max(...starts.map(train => data.window - Math.abs(s - train)))));
    assert.ok(text.includes(`shared ${smallest} of its ${data.window} readings`));
    const shared = positions([testStart]).filter(n => positions([trainStart]).includes(n));
    assert.ok(text.includes(`${shared.length} readings in both windows, from ${fmt(shared[0])} through ${fmt(shared.at(-1))}`));
    for (const n of [testStart,trainStart]) assert.ok(text.includes(`${fmt(n)}–${fmt(n+data.window-1)}`));
    const left = 10 * (trainStart - testStart), right = 10 * data.window;
    assert.ok(text.includes(`viewBox="0 0 ${left + right} 82"`));
    assert.ok(text.includes(`M${left} 2H${right}V28H${left}Z M${left} 54H${right}V80H${left}Z`));
});

test('the score, ranking and separate channel workload agree with actual evaluations', () => {
    const text = note('rover-windows');
    const data = JSON.parse(read('data/curiosity.json'));
    const rows = createWorkflow(data)(data.defaultVotes);
    assert.ok(text.includes(`${data.defaultVotes} of ${data.trees.length} votes`));
    const {hits,falseAlerts,misses} = evaluate(rows).solo;
    assert.ok(text.includes(`${hits}/${hits + falseAlerts} precision`));
    assert.ok(text.includes(`${hits}/${hits + misses} window recall`));
    const votes = positive => rows.filter(r => (overlap(r.start) > 0) === positive).map(r => r.detector.votes);
    assert.ok(Math.min(...votes(true)) > Math.max(...votes(false)));
    const held = JSON.parse(read('data/research/results.json')).experiments.find(x => x.id === 'supervised');
    const {workflow,dummy} = held.overall;
    assert.equal(held.channels.length, 6);
    assert.equal(workflow.events,9);
    assert.equal(workflow.detected, workflow.events);
    assert.equal(dummy.detected, workflow.detected);
    assert.equal(workflow.eligible, dummy.eligible);
    for (const n of [workflow.eligible,workflow.pending,workflow.reviewEpisodes,workflow.falseEpisodes,dummy.falseEpisodes]) {
        assert.ok(text.includes(fmt(n)));
    }
});

test('pending and missing records reopen the same dependencies with different explanations', () => {
    const text = note('evidence-change');
    const base = createReport();
    const signed = signReport(base.assessment.findings.reduce((current,finding) =>
        reviseReport(current,reviewFinding(current.assessment,finding.id,'confirm')), base));
    const reasons = new Set();
    for (const state of ['pending','missing']) {
        const next = reviseReport(signed,updateEvidence(signed.assessment,'location',state));
        assert.equal(next.status,'blocked');
        assert.throws(() => signReport(next));
        assert.equal(next.summary.approved,false);
        const [changed,stable] = next.sections;
        assert.ok(text.includes(`data-reopened="${changed.id}" data-preserved="${stable.id}"`));
        assert.equal(changed.approved,false);
        assert.equal(stable.approved,true);
        assert.strictEqual(stable,signed.sections[1]);
        assert.deepEqual(next.diff.rows.map(d=>d.id),['summary',changed.id]);
        const {pass,unresolved,fail,confirmed} = next.assessment.counts;
        assert.deepEqual([pass,unresolved,fail,confirmed],[1,1,0,1]);
        reasons.add(changed.claim.text);
        const restored = reviseReport(next,updateEvidence(next.assessment,'location','verified'));
        assert.equal(restored.canSign,false);
        assert.equal(restored.assessment.counts.pass,2);
        assert.equal(restored.assessment.counts.confirmed,1);
    }
    assert.equal(reasons.size,2);
});
