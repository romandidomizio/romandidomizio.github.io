import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { challengeDeck } from '../js/rover-challenge.js';
import { compareVote, parseReview, reviewSession, reviewURL } from '../js/rover-review.js';
import { incident, summarize } from '../js/rover-packet.js';
import { checkEnabled, checkResearch, checkStream, coordinate, referenceEffect } from '../js/rover-protocol.js';
import { tracePacket } from '../js/run-inspector.js';
import { originalTrace } from '../js/rover-trace.js';
import { overlap } from '../js/telemetry-evaluation.js';

const data = JSON.parse(readFileSync(new URL('../data/curiosity.json', import.meta.url)));
const session = (search = '') => reviewSession(data, search);
const research = file => JSON.parse(readFileSync(new URL('../data/research/' + file + '.json', import.meta.url)));

test('preserve bookmarks, reject duplicate parameters and strip untrusted text', () => {
    const { starts } = session();
    const defaults = { start: 3550, votes: 31, mode: 'original' };
    assert.deepEqual(parseReview('?start=0&votes=1.2&mode=constructor', starts), defaults);
    assert.deepEqual(parseReview('?start=4625&start=4635&votes=0x10', starts), defaults);
    for (const votes of [31,116,117,130]) {
        const s = parseReview('?start=4635&votes=' + votes, starts);
        assert.equal(s.votes, votes);
        assert.equal(s.start, 4635);
        const url = new URL(reviewURL('https://example.org/?text=private#contact', s));
        assert.deepEqual(parseReview(url.search, starts), s);
        assert(!url.href.includes('private'));
        assert.equal(url.hash, '');
    }
    assert.equal(new URL(reviewURL('https://example.org/', { ...defaults, mode: 'challenge' })).search, '?mode=challenge');
});

test('116 → 117 removes review, preserves the same input, then misses it', () => {
    const lab = session();
    assert.equal(lab.snapshot().start, 3550);
    assert.equal(lab.decide('clear').results.human.pending, 3);
    let s = lab.select({ start: 4635 });
    assert.equal(s.choices.get(3550), 'clear');
    assert.deepEqual(s.row.reviewer.examples.map(n => n.start), [4770,5580,5670]);
    assert(s.row.reviewer.examples[0].distance > 12.5);
    s = lab.select({ votes: 116 });
    assert.equal(s.choices.size, 0);
    assert.equal(s.row.detector.votes, 116);
    assert.equal(s.row.route, 'review');
    assert.equal(s.results.pair.pending, 5);
    assert.equal(lab.decide('alert').results.human.hits, 3);
    s = lab.select({ votes: 117 });
    assert.equal(s.start, 4635);
    assert.equal(s.row.route, 'clear');
    assert.equal(s.results.human.pending, 4);
    assert.equal(s.results.human.misses, 1);
    assert.equal(s.choices.size, 0);
    assert.equal(compareVote(lab.compare(130), 4635).misses, 3);
    assert.throws(() => lab.decide('alert'));
    assert.throws(() => lab.select({ votes: 0 }));
    assert.throws(() => lab.select({ start: 0 }));
    assert.equal(lab.snapshot().votes, 117);
});

test('queue has twelve normal neighbors across four disagreements with ten unique starts', () => {
    const s = session().snapshot();
    const contested = s.rows.filter(r => r.route === 'review');
    assert.deepEqual(contested.map(r => r.detector.votes), [34,123,122,116]);
    const all = contested.flatMap(r => r.reviewer.examples);
    assert.equal(all.length, 12);
    assert(all.every(n => n.label === 0));
    assert.equal(new Set(all.map(n => n.start)).size, 10);
});

test('practice mixes cases without repetition or official score mutations', () => {
    const s = session();
    const rows = s.snapshot().rows;
    const before = s.export();
    for (let seed = 0; seed < 30; seed++) {
        const deck = challengeDeck(rows, seed);
        assert.deepEqual(deck, challengeDeck(rows, seed));
        assert.equal(new Set(deck.map(r => r.start)).size, 6);
        assert(deck.some(r => overlap(r.start)));
        assert(deck.some(r => !overlap(r.start)));
        assert.equal(deck.filter(r => r.route === 'review').length, 2);
    }
    assert.notDeepEqual(challengeDeck(rows, 1), challengeDeck(rows, 2));
    assert.throws(() => challengeDeck(rows, -1));
    assert.throws(() => challengeDeck([], 1));
    assert.deepEqual(s.export(), before);
});

test('incident handoff is reproducible, including unresolved and incorrect human choices', () => {
    const s = session();
    for (const [choice, expected] of [[null, /Pending/], ['alert', /Differs/], ['clear', /Matches/]]) {
        const p = incident(data, choice ? s.decide(choice) : s.snapshot());
        assert.match(summarize(JSON.parse(JSON.stringify(p)), data).status, expected);
        for (const edit of [{ cutoff: 116 }, { revision: 'other' }, { schema: 'v0' }, { forestVotes: 14 }, { name: 'x' }]) {
            assert.throws(() => summarize({ ...p, ...edit }, data));
        }
    }
});

test('incident totals count votes for an alert even when the forest clears the window', () => {
    const s = session();
    for (const [start, votes, flags, verdict] of [
        [5, 31, 0, 'cleared'], [3550, 31, 34, 'flagged'],
        [4635, 116, 116, 'flagged'], [4635, 117, 116, 'cleared']
    ]) {
        const state = s.select({ start, votes });
        const packet = incident(data, state);
        assert.equal(packet.forestVotes, flags);
        const { summary } = summarize(packet, data);
        assert.equal(summary[0], `P-10 samples ${start} through ${start + 49}. ${flags} of 200 trees voted to flag the window. At a cutoff of ${votes}, the forest ${verdict} it.`);
        assert.match(originalTrace(state, packet.neighbors)[1][1].outputText, new RegExp('^' + flags + ' of 200 trees voted to flag'));
        assert.match(s.export().scope, /votes to flag/);
    }
});

test('trace records observable decisions, validates every ID and cannot create loops', () => {
    const s = session();
    for (const state of [s.snapshot(), s.decide('clear'), s.select({ votes: 117, start: 4635 })]) {
        const [run, steps] = originalTrace(state, state.row.reviewer.examples ?? []);
        const trace = tracePacket(run, steps);
        assert.equal(trace.events.length, 6);
        assert.equal(trace.events[4].reviewerAction, state.choices.get(state.start) ?? null);
        assert(!JSON.stringify(trace).includes('description'));
        assert.throws(() => tracePacket(run, [...steps, steps[0]]));
        assert.throws(() => tracePacket(run, [{ ...steps[0], parent: 'features' }]));
        assert.throws(() => tracePacket(run, [{ ...steps[0], sources: ['https://bad.example'] }]));
    }
});

test('the active checks explain the route even when removing one leaves the route unchanged', () => {
    const c = research('cases').cases.find(row => row.id === 'supervised-p-10-4684');
    const flags = rule => c.checks.filter(x => checkEnabled(x.id, rule) && x.flag).map(x => x.id);
    assert.deepEqual(flags('workflow'), ['forest']);
    assert.deepEqual(flags('withoutLearned'), []);
    assert.equal(checkEnabled('isolation', 'withoutLearned'), false);
    assert.deepEqual(coordinate(c.checks, c.evidence), { route: 'review', reason: 'one-flag' });
    assert.deepEqual(coordinate(c.checks, c.evidence, 'withoutLearned'),
        { route: 'review', reason: 'positive-neighbor' });
});

test('duplicates, invalid labels and unsorted references cannot turn review into clear', () => {
    const { checks, evidence } = research('cases').cases.find(row => row.id === 'supervised-c-1-1165');
    assert.equal(coordinate(checks, evidence).reason, 'positive-neighbor');
    const [first, second, third] = evidence.neighbors;
    assert.deepEqual(evidence.neighbors.map(n => n.label), [0, 0, 1]);
    for (const neighbors of [
        [first, second, { ...second }], [second, first, third], [first, second, { ...third, label: null }],
        [first, second, { ...third, start: third.start + 1 }], [first, second]
    ]) {
        assert.deepEqual(coordinate(checks, { ...evidence, neighbors }),
            { route: 'review', reason: 'missing-evidence' });
    }
    assert.equal(coordinate(checks, null).reason, 'missing-evidence');
    assert.equal(coordinate(checks, evidence, 'withoutEvidence').route, 'clear');
    assert.equal(coordinate(checks.map(x => ({ ...x, operator: '>' })), evidence).reason, 'invalid-check');
});

test('frozen calibration and interval records detect edits that need not change a decision', () => {
    const results = research('results'), calibration = research('calibration');
    const examples = research('cases');
    assert.equal(checkResearch(results, examples, calibration).size, examples.cases.length);
    for (const change of [
        c => c.checks[0].cutoff += 10, c => c.label = 1 - c.label, c => c.evidence.distance = 0,
        c => c.evidence.neighbors[0].label = 0, c => c.checks[0].operator = '>=',
        c => c.evidence.neighbors[1] = { ...c.evidence.neighbors[0] }
    ]) {
        const edited = structuredClone(examples);
        change(edited.cases.find(row => row.id === 'published-c-1-2155'));
        assert.throws(() => checkResearch(results, edited, calibration));
    }
    const wrongLabel = structuredClone(examples);
    wrongLabel.cases.find(row => row.id === 'supervised-p-10-4684').evidence.neighbors[0].label = 0;
    assert.throws(() => checkResearch(results, wrongLabel, calibration));
    assert.throws(() => checkResearch(results, examples, { ...calibration, rulesSha256: 'old' }));
});

test('the full timeline agrees with every example before any local rule changes', () => {
    const results = research('results');
    for (const c of research('cases').cases) {
        const stream = research('channels/' + c.experiment + '-' + c.channel.toLowerCase());
        checkStream(stream, c, results);
        assert.throws(() => checkStream({ ...stream, runs: stream.runs.slice(1) }, c, results));
        const altered = structuredClone(stream);
        altered.checks[0].flagged = c.checks[0].flag ? [] : [[c.end, c.end]];
        assert.throws(() => checkStream(altered, c, results));
    }
});

test('reference checks move only zero-flag clears to review on every eligible endpoint', () => {
    const results = research('results');
    for (const exp of results.experiments) {
        const totals = { reviews: 0, marked: 0 };
        for (const channel of exp.channels) {
            const s = research('channels/' + exp.id + '-' + channel.id.toLowerCase());
            const flags = new Uint8Array(s.samples);
            for (const c of s.checks) {
                for (const [start, end] of c.flagged) for (let i = start; i <= end; i++) flags[i]++;
            }
            const weak = new Uint8Array(s.samples);
            for (const [a, b] of [...s.verification.distant, ...s.verification.positive]) weak.fill(1, a, b + 1);
            const effect = { reviews: 0, marked: 0 };
            for (const [a, b, route] of s.runs) {
                for (let i = a; i <= b; i++) {
                    assert.equal(route, flags[i] >= 2 ? 'alert' : flags[i] || weak[i] ? 'review' : 'clear');
                    if (!flags[i] && weak[i]) {
                        effect.reviews++;
                        if (s.intervals.some(v => v.start <= i && i <= v.end)) effect.marked++;
                    }
                }
            }
            assert.deepEqual(referenceEffect(channel.metrics), effect);
            totals.reviews += effect.reviews;
            totals.marked += effect.marked;
        }
        assert.deepEqual(referenceEffect(exp.overall), totals);
    }
    const altered = structuredClone(results);
    altered.experiments[0].sensitivity.overall.workflow.pending++;
    assert.throws(() => checkResearch(altered, research('cases'), research('calibration')));
});
