import { createWorkflow } from './telemetry-engine.js?v=dbaac4241435';
import { evaluate, event as interval, overlap } from './telemetry-evaluation.js';

export const initial = { start: 3550, votes: 31 };
export const modes = ['original', 'extended', 'sandbox', 'challenge'];
// The detector counts votes for the alert class, including when it clears a window.
export function flagTally(count) {
    return `${count} of 200 trees voted to flag`;
}

export function parseReview(search, starts) {
    const query = new URLSearchParams(search);
    function param(name) {
        if (query.getAll(name).length !== 1) return;
        return query.get(name);
    }
    const numeric = key => /^\d{1,4}$/.test(param(key)) ? Number(param(key)) : NaN;
    const start = numeric('start');
    const votes = numeric('votes');
    return {
        start: starts.includes(start) ? start : initial.start,
        votes: votes >= 1 && votes <= 200 ? votes : initial.votes,
        mode: modes.includes(param('mode')) ? param('mode') : 'original'
    };
}

export function reviewURL(base, { start, votes, mode }) {
    const url = new URL('/telemetry.html', base);
    if (mode !== 'original') url.searchParams.set('mode', mode);
    if (!['challenge', 'extended'].includes(mode)) {
        url.searchParams.set('start', start);
        if (votes !== initial.votes) url.searchParams.set('votes', votes);
    }
    return url.href;
}

export function reviewSession(data, search) {
    const began = performance.now();
    const run = createWorkflow(data);
    const starts = data.windows.map(([i]) => i);
    let { start, votes, mode } = parseReview(search, starts);
    const initMs = performance.now() - began;
    const choices = new Map();
    let rows;
    let routeMs;
    function route() {
        const now = performance.now();
        rows = run(votes);
        routeMs = performance.now() - now;
        choices.clear();
    }
    route();
    function snapshot() {
        const index = starts.indexOf(start);
        return { start, votes, mode, rows, row: rows[index], index, initMs, routeMs,
            choices: new Map(choices), results: evaluate(rows, choices) };
    }
    return {
        snapshot, starts, compare: run,
        select(next, reset = false) {
            const { start: i = start, votes: v = votes, mode: m = mode } = next;
            if (!starts.includes(i) || !modes.includes(m) || !Number.isInteger(v) || v < 1 || v > 200) {
                throw new RangeError('Choose a valid test window, mode and cutoff.');
            }
            start = i;
            mode = m;
            if (v !== votes || reset) {
                votes = v;
                route();
            }
            return snapshot();
        },
        decide(choice) {
            if (mode !== 'original' || rows[starts.indexOf(start)].route !== 'review' ||
                    !['clear', 'alert'].includes(choice)) throw new RangeError('No matching review.');
            choices.set(start, choice);
            return snapshot();
        },
        export() {
            return {
                schema: 2, origin: 'Recorded MSL telemetry · original study', execution: 'Local browser inference',
                scope: 'Overlapping test windows from one event. Detector counts are votes to flag. Decisions are a portfolio extension.',
                channel: 'MSL P-10', sourceRevision: data.revision, windowLength: data.window,
                labeledIntervalInclusive: [interval.first, interval.last], voteCutoff: votes,
                treeCount: data.trees.length, reviewerCutoff: 0.5, selectedStart: start,
                results: evaluate(rows, choices), windows: rows.map(row => ({
                    ...row, labeledSamples: overlap(row.start), humanDecision: choices.get(row.start) ?? null
                }))
            };
        }
    };
}

export function compareVote(rows, start) {
    const row = rows.find(r => r.start === start);
    if (!row) throw new RangeError('Missing example.');
    return { votes: row.detector.votes, route: row.route, ...evaluate(rows).pair };
}
