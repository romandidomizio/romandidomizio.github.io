// The caller starts this only on a new document with an existing grant.
// Buffered timing entries can cover the whole load, including time before import.
const noop = () => {};
const valid = value => Number.isFinite(value) && value >= 0;
const capacity = 32;
const threshold = 16;

export function observeVitals(report) {
    let doc, perf, Observer, types;
    try {
        const win = globalThis.window;
        doc = win?.document;
        if (typeof report !== 'function' || doc?.visibilityState !== 'visible' || doc.prerendering) return noop;
        perf = win.performance;
        Observer = win.PerformanceObserver;
        types = Observer?.supportedEntryTypes;
        if (!types) return noop;
        if (perf.getEntriesByType('navigation')[0]?.activationStart) return noop;
        if (types.includes('visibility-state') &&
            perf.getEntriesByType('visibility-state').some(state => state.name === 'hidden')) return noop;
    } catch { return noop; }

    let active = true;
    const finish = [];
    // Each metric can fail independently. Never retain an entry, a target or
    // event details. A missing or incomplete observation isn't a zero score.
    function watch(metric, options, add, result) {
        if (!options.every(item => types.includes(item.type))) return;
        let observer, complete = true;
        function disconnect() {
            try { observer?.disconnect(); } catch { /* Still close the other streams. */ }
        }
        function read(entries) {
            for (const entry of entries) {
                if (add(entry) === false) {
                    complete = false;
                    break;
                }
            }
        }
        try {
            observer = new Observer((list, _, info) => {
                if (!active || !complete) return;
                try {
                    if (info?.droppedEntriesCount) complete = false;
                    else read(list.getEntries());
                } catch { complete = false; }
            });
            for (const option of options) observer.observe({ ...option, buffered: true });
        } catch {
            disconnect();
            return;
        }
        finish.push(flush => {
            try {
                if (!flush || !complete) return;
                read(observer.takeRecords());
                if (!complete) return;
                const value = result();
                if (valid(value) && value <= (metric === 'cls' ? 10000000 : 120000)) {
                    return [metric, Math.round(value)];
                }
            } catch { /* The browser couldn't supply a final value. */ }
            finally { disconnect(); }
        });
    }

    // The browser stops producing LCP candidates after the first interaction.
    let lcp;
    watch('lcp', [{ type: 'largest-contentful-paint' }], ({ startTime }) => {
        if (!valid(startTime)) return false;
        lcp = startTime;
    }, () => lcp);

    let first, last, sum = 0, cls = 0;
    watch('cls', [{ type: 'layout-shift' }], ({ startTime, value, hadRecentInput }) => {
        if (hadRecentInput === true) return;
        if (hadRecentInput !== false || !valid(value) || !valid(startTime) || startTime < last) return false;
        if (!value) return;
        if (!sum || startTime - last >= 1000 || startTime - first >= 5000) {
            first = startTime;
            sum = 0;
        }
        last = startTime;
        sum += value;
        cls = Math.max(cls, sum);
    }, () => {
        if (perf.getEntriesByName('first-contentful-paint', 'paint').length) return cls * 1000000;
    });

    // Earlier short events may be missing from the browser buffer. Only
    // start before input, and require a browser count for the p98 rank.
    let initialCount;
    try { initialCount = perf.interactionCount; } catch { /* INP unavailable. */ }
    const slow = [];
    if (initialCount === 0) {
        watch('inp', [{ type: 'event', durationThreshold: threshold }, { type: 'first-input' }],
            ({ interactionId, duration }) => {
                if (interactionId === 0) return;
                if (!Number.isSafeInteger(interactionId) || interactionId < 0 || !valid(duration)) return false;
                const prior = slow.find(item => item.id === interactionId);
                if (prior) {
                    if (prior.ms >= duration) return;
                    prior.ms = duration;
                } else {
                    if (slow.length === capacity && duration <= slow.at(-1).ms) return;
                    slow.push({ id: interactionId, ms: duration });
                }
                slow.sort((a, b) => b.ms - a.ms);
                if (slow.length > capacity) slow.pop();
            }, () => {
                // Discard the slowest interaction for each complete group of 50.
                // Omit a rank beyond the retained or observed interactions.
                const count = perf.interactionCount;
                if (!Number.isSafeInteger(count) || count < slow.length) return;
                const ms = slow[Math.floor(count / 50)]?.ms;
                // Only first-input can surface a shorter duration. A missing
                // interaction could outrank it without reaching the threshold.
                if (ms >= threshold || count === slow.length) return ms;
            });
    }

    function stop(flush = false) {
        if (flush !== true) report = undefined;
        if (!active) return;
        active = false;
        try { doc.removeEventListener('visibilitychange', onVisibility); } catch { /* Already inactive. */ }
        const samples = finish.map(done => done(flush === true));
        finish.length = slow.length = 0;
        for (const sample of samples) {
            if (sample && report) {
                try { report(...sample); } catch { /* A failed submission must not interrupt navigation. */ }
            }
        }
        report = undefined;
    }
    function onVisibility(event) {
        if (event.isTrusted && doc.visibilityState === 'hidden') stop(true);
    }
    try {
        if (finish.length) doc.addEventListener('visibilitychange', onVisibility);
    } catch { stop(); }
    return stop;
}
