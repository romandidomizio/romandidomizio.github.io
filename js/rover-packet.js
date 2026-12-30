import { overlap } from './telemetry-evaluation.js';
import { flagTally, reviewSession } from './rover-review.js';

// Deliberately small interface between the alert lab and incident reporting.
// Recompute at the trust boundary instead of trusting imported counters.
export function incident(data, state) {
    const { start, votes, row, choices } = state;
    const selected = choices.get(start) ?? null;
    return {
        schema: 'rover-evidence/1', revision: data.revision, channel: 'MSL P-10',
        origin: 'Recorded NASA telemetry · Portfolio review extension',
        mode: 'Local browser inference', start, end: start + 49, cutoff: votes,
        forestVotes: row.detector.votes, forest: row.detector.decision, logisticScore: row.reviewer.score,
        reviewer: row.reviewer.decision, route: row.route, action: selected,
        neighbors: row.reviewer.examples || [], labeledSamples: overlap(start)
    };
}

export function summarize(packet, data) {
    if (packet?.schema !== 'rover-evidence/1' || packet.revision !== data.revision ||
        !Number.isInteger(packet.start) || !Number.isInteger(packet.cutoff)) throw new TypeError('Unsupported rover evidence.');
    const session = reviewSession(data, '');
    session.select({ start: packet.start, votes: packet.cutoff });
    if (packet.action !== null) session.decide(packet.action);
    const expected = incident(data, session.snapshot());
    if (Object.keys(packet).length !== Object.keys(expected).length ||
        Object.keys(expected).some(k => JSON.stringify(expected[k]) !== JSON.stringify(packet[k]))) {
        throw new TypeError('Inputs and results differ. Run the review again.');
    }
    const { start, end, forestVotes, cutoff, forest, reviewer, route, action, labeledSamples } = expected;
    const verdict = action ?? route;
    const status = verdict === 'review' ? 'Pending human review' :
        (verdict === 'alert') === (labeledSamples > 0) ? 'Matches the recorded label' : 'Differs from the recorded label';
    return {
        schema: 'rover-summary/1', status, evidence: expected,
        summary: [
            `P-10 samples ${start} through ${end}. ${flagTally(forestVotes)} the window. At a cutoff of ${cutoff}, the forest ${forest === 'alert' ? 'flagged' : 'cleared'} it.`,
            `The logistic reviewer ${reviewer === 'alert' ? 'flagged' : 'cleared'} the window. ${route === 'review' ? 'The disagreement required human review.' : 'Agreement bypassed review.'}`,
            action ? `The visitor chose ${action}.` : 'No human decision recorded.',
            `${labeledSamples} of 50 samples overlap the recorded interval. ${status}.`
        ],
        limitation: 'One event with overlapping windows. This portfolio exercise cannot diagnose equipment or certify a system.'
    };
}
