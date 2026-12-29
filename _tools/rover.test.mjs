import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { challengeDeck, compareVote, parseReview, reviewSession, reviewURL } from '../js/rover-review.js';
import { incident, summarize } from '../js/rover-packet.js';
import { tracePacket } from '../js/run-inspector.js';
import { originalTrace } from '../js/rover-trace.js';
import { overlap } from '../js/telemetry-evaluation.js';

const data = JSON.parse(readFileSync(new URL('../data/curiosity.json', import.meta.url)));
const session = (search = '') => reviewSession(data, search);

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
