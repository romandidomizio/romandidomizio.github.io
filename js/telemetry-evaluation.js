// Retrospective evaluation only. The notebook labels a window if any of
// its 50 samples overlap the published P-10 interval (inclusive endpoints).
export const event = { first: 4590, last: 4720 };

export function overlap(start) {
    return Math.max(0, Math.min(start + 49, event.last) - Math.max(start, event.first) + 1);
}

export function evaluate(rows, decisions = new Map()) {
    function totals(pick) {
        const result = { hits: 0, falseAlerts: 0, misses: 0, pending: 0, pendingPositive: 0 };
        for (const row of rows) {
            const labeled = overlap(row.start) > 0;
            const decision = pick(row);
            if (decision === 'review') {
                result.pending++;
                if (labeled) result.pendingPositive++;
            } else if (decision === 'alert') {
                if (labeled) result.hits++;
                else result.falseAlerts++;
            } else if (labeled) result.misses++;
        }
        return result;
    }
    return {
        solo: totals(row => row.detector.decision),
        pair: totals(row => row.route),
        human: totals(row => {
            const choice = decisions.get(row.start);
            if (row.route === 'review' && ['alert', 'clear'].includes(choice)) return choice;
            return row.route;
        })
    };
}
