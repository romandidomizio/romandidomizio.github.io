// The scores were computed offline. Re-evaluate the published routing
// rule locally, without passing it a test label. Fail closed on missing data.
const sets = new Set(['workflow', 'withoutStatistical', 'withoutTemporal', 'withoutLearned', 'withoutEvidence']);
const omittedBy = {
    statistical: 'withoutStatistical', temporal: 'withoutTemporal',
    isolation: 'withoutLearned', forest: 'withoutLearned'
};
export const checkEnabled = (id, policy) => omittedBy[id] !== policy;

function validNeighbors(near, supervised) {
    if (!Array.isArray(near) || near.length !== 3) return false;
    const used = new Set();
    for (const n of near) {
        if (!Number.isFinite(n?.distance) || n.distance < 0 ||
            typeof n.channel !== 'string' || !/^[A-Z]-[0-9]{1,2}$/.test(n.channel) ||
            !Number.isInteger(n.start) || n.start < 0 ||
            n.start % 50 || n.end !== n.start + 49 ||
            (supervised ? ![0,1].includes(n.label) : n.label !== null)) return false;
        used.add(n.channel + '.' + n.start);
    }
    return used.size === 3 && near[0].distance <= near[1].distance && near[1].distance <= near[2].distance;
}

export function coordinate(checks, evidence, policy = 'workflow') {
    if (!sets.has(policy)) throw new TypeError('Unregistered policy');
    const bad = reason => ({ route: 'review', reason });
    if (!Array.isArray(checks) || checks.length !== 3 ||
        new Set(checks.map(s => s?.id)).size !== 3 ||
        !checks.some(c => c?.id === 'temporal') || !checks.some(c => c?.id === 'statistical') ||
        Array.from(checks).some(c => typeof c?.id !== 'string' || !Object.hasOwn(omittedBy, c.id) || !Number.isFinite(c.score) ||
            !Number.isFinite(c.cutoff))) return bad('invalid-check');
    const supervised = checks.some(c => c.id === 'forest');
    if (!checks.every(c => c.operator === (supervised ? '>=' : '>'))) return bad('invalid-check');
    const active = checks.filter(c => checkEnabled(c.id, policy));
    const count = active.filter(c => c.operator === '>' ? c.score > c.cutoff : c.score >= c.cutoff).length;
    const near = evidence?.neighbors;
    if (policy !== 'withoutEvidence' && (!validNeighbors(near, supervised) ||
        !Number.isFinite(evidence.limit) || evidence.limit < 0)) return bad('missing-evidence');
    if (count >= 2) return { route: 'alert', reason: 'two-or-more' };
    if (count === 1) return bad('one-flag');
    if (policy !== 'withoutEvidence') {
        if (near[2].distance > evidence.limit) return bad('insufficient-evidence');
        if (near.some(n => n.label === 1)) return bad('positive-neighbor');
    }
    return { route: 'clear', reason: 'all-clear' };
}

// Bypassing reference verification changes only zero-flag cases. The
// additional reviews must come from clears, including the marked subset.
export function referenceEffect({ workflow: full, withoutEvidence: bypass }) {
    const reviews = full.pending - bypass.pending;
    const marked = full.pendingPositive - bypass.pendingPositive;
    require(['eligible', 'positive', 'tp', 'fp', 'alertEpisodes', 'detected', 'falseEpisodes']
        .every(key => full[key] === bypass[key]) &&
        Number.isSafeInteger(reviews) && Number.isSafeInteger(marked) && marked >= 0 &&
        reviews >= marked && bypass.fn - full.fn === marked && bypass.tn - full.tn === reviews - marked);
    return { reviews, marked };
}

function require(ok) {
    if (!ok) throw new Error('Wrong research artifact');
}
function sameProtocol(data, results) {
    return data.schema === 1 && data.protocol === 'msl-1' &&
        data.protocolSha256 === results.protocolSha256 && data.rulesSha256 === results.rulesSha256;
}

export function checkResearch(results, examples, calibration) {
    require([results.protocolSha256, results.rulesSha256].every(hash => /^[a-f0-9]{64}$/.test(hash)));
    require([results, examples].every(data => sameProtocol(data, results) && data.window === 50));
    if (calibration !== undefined) require(sameProtocol(calibration, results));
    require(results.experiments.length === 2 && new Set(results.experiments.map(e => e.id)).size === 2);
    const bank = new Map();
    const published = results.experiments.find(e => e.id === 'published');
    const marked = (channel, end) => channel.intervals.some(i => i.start <= end && end <= i.end);
    for (const c of examples.cases) {
        const exp = results.experiments.find(e => e.id === c.experiment);
        const channel = exp?.channels.find(row => row.id === c.channel);
        require(channel && Number.isInteger(c.end) && c.end >= channel.firstEligible && c.end < channel.samples);
        require(!bank.has(c.id) && c.id === c.experiment + '-' + c.channel.toLowerCase() + '-' + c.end);
        require(c.bin === 5 && c.means.length === 10 && c.means.every(Number.isFinite) && c.end - c.start === 49);
        require(Array.isArray(c.tags) && c.label === Number(marked(channel, c.end)));
        const out = coordinate(c.checks, c.evidence);
        require(out.route === c.route && c.reason === out.reason);
        require(!['invalid-check','missing-evidence'].includes(out.reason));
        const support = c.evidence;
        require(support.distance === support.neighbors[2].distance &&
            support.sufficient === (support.distance <= support.limit));
        require(c.checks.every((x, i) => x.id === exp.checks[i]));
        // Check the recorded evidence independently of the visitor's policy.
        // Only training endpoints have labels in the supervised reference bank.
        const supervised = c.experiment === 'supervised';
        for (const n of support.neighbors) {
            if (!supervised) require(n.channel === c.channel);
            else {
                const source = published.channels.find(row => row.id === n.channel);
                require(source && /^[FMT]-/.test(n.channel) && n.end < source.samples &&
                    n.label === Number(marked(source, n.end)));
            }
        }
        if (calibration !== undefined) {
            const lock = supervised ? calibration.supervised : calibration.published[c.channel];
            require(lock.distanceLimit === support.limit &&
                c.checks.every(x => x.operator === lock.operator && x.cutoff === lock.cutoffs[x.id]));
            if (!supervised) require(support.neighbors.every(n => n.start / 50 < lock.bankWindows));
        }
        for (const key of sets) if (key !== 'workflow') {
            require(coordinate(c.checks, c.evidence, key).route === c.ablations[key]);
        }
        require(c.checks.every(x => x.flag === (x.operator === '>' ? x.score > x.cutoff : x.score >= x.cutoff)));
        bank.set(c.id, c);
    }
    for (const exp of results.experiments) {
        require(['supervised','published'].includes(exp.id));
        for (const channel of exp.channels) {
            require(/^[A-Z]-[0-9]{1,2}$/.test(channel.id));
            for (const event of channel.intervals) {
                const selected = bank.get(event.case);
                require(selected?.channel === channel.id && selected.experiment === exp.id &&
                    selected.end >= event.start && selected.end <= event.end);
            }
            referenceEffect(channel.metrics);
            for (const method of exp.methods) {
                const m = channel.metrics[method.id];
                require(m.pending + m.tp + m.fp + m.tn + m.fn === m.eligible && m.eligible === channel.samples - 49);
                require(m.positive === m.tp + m.fn + m.pendingPositive && m.detected + m.missed === m.events);
            }
        }
        // Both menu populations use frozen aggregates. Check the sensitivity
        // view against its actual channels before offering a comparison.
        require(exp.sensitivity.excluded.length === 1 && exp.sensitivity.excluded[0] === 'P-14');
        for (const [totals, channels] of [[exp.overall, exp.channels],
            [exp.sensitivity.overall, exp.channels.filter(c => c.id !== 'P-14')]]) {
            referenceEffect(totals);
            for (const method of exp.methods) {
                for (const key of ['eligible','positive','pending','pendingPositive','tp','tn','fp','fn','detected',
                    'missed','events','alertEpisodes','falseEpisodes']) {
                    require(totals[method.id][key] === channels.reduce((n,c) => n + c.metrics[method.id][key], 0));
                }
            }
        }
    }
    return bank;
}

// The on-demand channel must describe the same unmodified replay, even
// while the visitor is trying a different rule for the selected endpoint.
export function checkStream(s, example, results) {
    const exp = results.experiments.find(e => e.id === example.experiment);
    const channel = exp.channels.find(row => row.id === example.channel);
    require(sameProtocol(s, results) && s.experiment === exp.id && s.channel === channel.id &&
        s.samples === channel.samples && s.firstEligible === 49 && s.window === 50 &&
        s.bin === 5 && Number.isInteger(s.lastBin) && s.lastBin >= 5 && s.lastBin < 10 &&
        s.means.every(Number.isFinite) && (s.means.length - 1) * s.bin + s.lastBin === s.samples);
    require(s.intervals.length === channel.intervals.length && s.intervals.every((v, i) =>
        ['start','end','kind'].every(k => v[k] === channel.intervals[i][k])));
    const inside = ([a,b]) => a <= example.end && example.end <= b;
    require(s.checks.length === example.checks.length && s.checks.every((v, i) => {
        const c = example.checks[i];
        return v.id === c.id && v.operator === c.operator && v.cutoff === c.cutoff && v.flagged.some(inside) === c.flag;
    }));
    let next = s.firstEligible;
    const totals = { alert: 0, review: 0, clear: 0 };
    for (const [start,end,route] of s.runs) {
        require(start === next && Number.isInteger(end) && end >= start && Object.hasOwn(totals, route));
        if (inside([start,end])) require(route === example.route);
        totals[route] += end - start + 1;
        next = end + 1;
    }
    const m = channel.metrics.workflow;
    require(next === s.samples && totals.alert === m.tp + m.fp &&
        totals.clear === m.tn + m.fn && totals.review === m.pending);
}
