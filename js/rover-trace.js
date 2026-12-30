import { flagTally } from './rover-review.js';
import { overlap } from './telemetry-evaluation.js';

export function originalTrace(state, nearest) {
    const { row, choices, votes, start, initMs, routeMs } = state;
    const pick = choices.get(start);
    const review = row.route === 'review';
    const input = 'P-10.' + start;
    const pending = review && !pick;
    const sources = [input, 'aegisnav.P-10'];
    const events = [
        { id: 'features', name: 'Input check', input, output: 'test-features', sources,
            reason: 'validated-export', description: 'I validate the exported model shape and use the same feature order for both classifiers.',
            inputText: '50 original samples starting at ' + start + '.',
            outputText: '23 precomputed, standardized features. The chart is a separate view.',
            assumption: 'The notebook fits the scaler on training windows. Its outlier bounds use the full series.',
            failure: 'An invalid model file stops the review.' },
        { id: 'models', parent: 'features', name: 'Two models', input: 'test-features', output: 'scores', sources,
            reason: 'independent-inference', ms: initMs,
            description: 'The forest and logistic model read the same features. Neither reads the other’s prediction. Timing covers setup and inference on all 243 windows.',
            outputText: flagTally(row.detector.votes) + '. Logistic score ' + row.reviewer.score.toPrecision(4) + '.',
            assumption: 'Both models can repeat the same error. The outputs use different scales.',
            failure: 'A missing classifier stops the run.' },
        { id: 'route', parent: 'models', name: 'Coordinator', input: 'scores', output: row.route, sources,
            reason: review ? 'models-disagree' : 'models-agree', ms: routeMs,
            description: 'The coordinator checks the alert vote count against ' + votes + ' and the logistic score against 0.5. Time includes routing and evidence lookups for all windows at this cutoff.',
            outputText: review ? 'The two decisions disagree. Ask for evidence.' : 'Both say ' + row.route + '. Skip human review.',
            assumption: 'Each cutoff includes equality. Changing the cutoff clears prior decisions.',
            failure: 'Reject a cutoff outside 1 to 200.' },
        { id: 'search', parent: 'route', name: 'Retrieval', input: row.route, output: review ? 'neighbors' : 'bypass',
            sources: nearest.map(n => 'train.' + n.start), status: review ? 'complete' : 'skipped',
            reason: review ? 'nearest-disjoint' : 'no-escalation',
            description: 'On disagreement I rank 726 training windows by distance in standardized feature space. I skip any overlap with the query or an earlier pick.',
            outputText: review ? 'Distances ' + nearest.map(n => n.distance.toFixed(3)).join(', ') + '.' : 'No examples retrieved.',
            assumption: 'A close match can have a different label. The original workflow has no distance limit.',
            failure: 'The route stays unresolved even if the evidence is weak.' },
        { id: 'reviewer', parent: 'search', name: 'Human review', mode: 'Human decision', input: review ? 'neighbors' : 'bypass',
            output: pick ?? row.route, sources, status: pending ? 'review' : review ? 'complete' : 'skipped',
            reason: pick ? 'visitor-resolved' : pending ? 'waiting-for-review' : 'automatic-decision', action: pick ?? null,
            description: 'Only a person can resolve an escalated window in this workflow.',
            outputText: pending ? 'Pending. The evaluator leaves this unresolved.' : (pick ? 'You chose ' + pick + '.' : 'Automatic ' + row.route + '.'),
            assumption: 'A review can also be wrong.', failure: 'Leave the window pending.' },
        { id: 'evaluate', parent: 'reviewer', name: 'Evaluator', mode: 'Local calculation', input: pick ?? row.route, output: 'window-counts',
            sources: ['P-10.labels'], reason: pending ? 'unresolved' : 'label-comparison',
            description: 'I compare each resolved decision with its test label after routing. Both models trained on other windows from this event.',
            outputText: pending ? 'No verdict yet.' : overlap(start) + ' of 50 readings overlap the recorded interval.',
            assumption: 'Any overlap makes a window positive. All seven positive test windows come from one event.',
            failure: 'Without the interval there is no measured result.' }
    ];
    return [{ id: 'p10-' + start + '-' + votes, lab: 'curiosity', origin: 'Recorded P-10 data', mode: 'Browser inference' }, events];
}
