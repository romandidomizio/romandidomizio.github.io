// The scores were computed offline. Re-evaluate the published routing
// rule locally, without passing it a test label. Fail closed on missing data.
const sets = new Set(['workflow', 'withoutStatistical', 'withoutTemporal', 'withoutLearned', 'withoutEvidence']);
const known = new Set(['statistical', 'temporal', 'isolation', 'forest']);
export function coordinate(checks, evidence, policy = 'workflow') {
    if (!sets.has(policy)) throw new TypeError('Unregistered policy');
    const bad = reason => ({ route: 'review', reason });
    if (!Array.isArray(checks) || checks.length !== 3 ||
        new Set(checks.map(s => s?.id)).size !== 3 ||
        !checks.some(c => c?.id === 'temporal') || !checks.some(c => c?.id === 'statistical') ||
        checks.some(c => !known.has(c?.id) || !Number.isFinite(c.score) || !Number.isFinite(c.cutoff) ||
            !['>=','>'].includes(c.operator))) return bad('invalid-check');
    const active = checks.filter(c =>
        !(policy === 'withoutStatistical' && c.id === 'statistical') &&
        !(policy === 'withoutTemporal' && c.id === 'temporal') &&
        !(policy === 'withoutLearned' && ['isolation','forest'].includes(c.id)));
    const count = active.filter(c => c.operator === '>' ? c.score > c.cutoff : c.score >= c.cutoff).length;
    const near = evidence?.neighbors;
    if (policy !== 'withoutEvidence' && (!Array.isArray(near) || near.length !== 3 ||
        !Number.isFinite(evidence.limit) || evidence.limit < 0 ||
        near.some((n,i) => !Number.isFinite(n?.distance) || n.distance < 0 || ![0,1,null].includes(n.label) ||
            (i && n.distance < near[i-1].distance)))) return bad('missing-evidence');
    if (count >= 2) return { route: 'alert', reason: 'two-or-more' };
    if (count === 1) return bad('one-flag');
    if (policy !== 'withoutEvidence') {
        if (near[2].distance > evidence.limit) return bad('insufficient-evidence');
        if (near.some(n => n.label === 1)) return bad('positive-neighbor');
    }
    return { route: 'clear', reason: 'all-clear' };
}

export function checkResearch(results, examples) {
    const require = ok => { if (!ok) throw new Error('Wrong research artifact'); };
    require([results, examples].every(data => data.schema === 1 && data.protocol === 'msl-1' && data.window === 50));
    require(examples.protocolSha256 === results.protocolSha256 && results.rulesSha256 === examples.rulesSha256);
    require(results.experiments.length === 2 && new Set(results.experiments.map(e => e.id)).size === 2);
    const bank = new Map();
    for (const example of examples.cases) {
        const c = example;
        require(!bank.has(c.id) && c.id === c.experiment + '-' + c.channel.toLowerCase() + '-' + c.end);
        require(c.means.length === 10 && c.means.every(Number.isFinite) && c.end - c.start === 49);
        const out = coordinate(c.checks, c.evidence);
        require(out.route === c.route && c.reason === out.reason);
        require(!['invalid-check','missing-evidence'].includes(out.reason));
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
            for (const event of channel.intervals) require(bank.get(event.case)?.channel === channel.id);
            for (const method of exp.methods) {
                const m = channel.metrics[method.id];
                require(m.pending + m.tp + m.fp + m.tn + m.fn === m.eligible && m.eligible === channel.samples - 49);
                require(m.positive === m.tp + m.fn + m.pendingPositive && m.detected + m.missed === m.events);
            }
        }
        for (const method of exp.methods) {
            for (const key of ['eligible','positive','pending','pendingPositive','tp','tn','fp','fn','detected','missed','falseEpisodes']) {
                require(exp.overall[method.id][key] === exp.channels.reduce((n,c) => n + c.metrics[method.id][key], 0));
            }
        }
    }
    return bank;
}
