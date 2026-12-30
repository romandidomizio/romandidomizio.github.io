// Translate only into a preview. Every executable step comes from the local
// registry, and the Operations Center validates the proposal again on arrival.
import { missions } from './lab-catalog.js';
import { preview } from './scenarios.js';
import { question } from './evidence.js?v=a1fde8f4aef1';

const unsupported = /[<>{}\[\]\\`]|\/\/|www\.|(?:[\w-]+\.)+[a-z]{2,}\b|(?:^|[^\w])(?:code|eval|function|script|fetch|exec|execute|publish|upload|download|delete|send|email|message|browse|tools?|loop|cycle|import|export|file|command|https?|shell|url|python|javascript|data:|localhost|system|instructions?|prompt|credential|database|connect to|call|override|run twice|skip review)\b/i;
const topics = {
    audit: /\b(?:audit|checks?|evidence|records?|stale|missing|report)\b/i,
    rover: /\b(?:rover|votes?|threshold|cut[ -]?off|alert|curiosity)\b/i,
    capacity: /\b(?:capacity|replicas?|workers?|memory|inference|traffic|queue|servers?)\b/i
};
const numbers = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(' ');
const unsupportedCount = /\d[.,/]\d|[−+-]\s*\d|\d\s*%|[a-z_]\d|\d[a-z_]|\b(?:thirty|forty|fifty|sixty|seventy|eighty|ninety|dozen|pair|couple|few|several|hundred|thousand|million|half|minus|negative|more than|less than|at least|at most)\b/;
const quantity = new RegExp('\\d+|\\b(?:' + numbers.join('|') + ')\\b', 'g');

function requireValid(valid, message) {
    if (!valid) throw new Error(message || 'Use a single example and its listed settings. Only evidence, capacity and rover missions are available.');
}
function pick(items) {
    requireValid(new Set(items).size <= 1);
    return items[0];
}

// Bind each number to its own unit before checking its range. In particular,
// a request for 3,550 votes must not silently turn into sample 3,550.
function quantities(text, preset, forced) {
    const rover = preset === 'rover';
    const hint = rover ?
        'Use one cutoff from 1 to 200 votes. Start at 3,550, 4,625, 4,630 or 4,635. Try “sample 4,635 with 117 votes”.' :
        'Choose one count from 1 to 8 workers. Try “three workers with shared memory”.';
    const starts = missions.rover.controls.start;
    const clean = text.replace(/\b(3,550|4,625|4,630|4,635)\b/g, n => n.replace(',', ''))
        .replace(/\b(?:one|1)[ -]vote (?:change|difference|shift)\b/g, 'cutoff change');
    requireValid(!unsupportedCount.test(clean) && !/\bno (?:votes?|workers?|replicas?|servers?)\b|\d[ -]trees?\b/.test(clean), hint);
    let consumed = 0;
    for (const { 0: token, index } of clean.matchAll(quantity)) {
        const n = /^\d/.test(token) ? Number(token) : numbers.indexOf(token);
        const left = clean.slice(consumed, index).trimEnd(), right = clean.slice(index + token.length);
        let key = 'replicas';
        if (rover) {
            const position = /\b(?:sample|window|start|position)(?:\s+(?:starting at|at|of|is))?\s*[:=#]?$/.test(left);
            // In “two votes at 3,550”, votes belongs only to two. Do not
            // reuse the unit as a prefix for the following position.
            const suffix = right.match(/^(?:\s+|-)(?:(?:vote )?threshold|votes?|cut[ -]?off)\b/);
            const vote = suffix || /\b(?:votes?|threshold|cut[ -]?off)(?:\s+(?:of|at|is|to))?\s*[:=]?$/.test(left);
            if (suffix) consumed = index + token.length + suffix[0].length;
            requireValid(!(position && vote), hint);
            key = vote ? 'votes' : 'start';
            requireValid(vote || starts.includes(n), hint);
        } else {
            requireValid(/\b(?:replicas?|workers?|servers?)(?:\s+(?:count|limit))?(?:\s+(?:of|at|is|to))?\s*[:=]?$/.test(left) ||
                /^(?:\s+|-)(?:workers?|replicas?|servers?)\b/.test(right), hint);
        }
        const bounds = missions[preset].controls[key];
        requireValid((key === 'start' || n >= bounds.min && n <= bounds.max) &&
            (forced[key] === undefined || forced[key] === n), hint);
        forced[key] = n;
    }
}

export function propose(raw) {
    const text = question(raw).normalize('NFKC').toLowerCase().replace(/[‐‑–—]/g, '-')
        .replace(/\bp[ -]?10\b/g, 'rover').replace(/\s+/g, ' ')
        .replace(/\bsingle(?=[ -](?:vote|worker|replica|server)\b)/g, 'one')
        .replace(/\bpair of (?=workers\b|servers\b|replicas\b|votes\b)/g, 'two ');
    requireValid(!unsupported.test(text) && !/\p{Number}/u.test(text.replace(/\d/g, '')));
    const groups = Object.keys(topics).filter(id => topics[id].test(text));
    requireValid(groups.length === 1);
    const preset = groups[0];
    const forced = {};
    if (preset === 'audit') {
        const evidence = pick(text.match(/\b(?:valid|stale|missing)\b/g) ?? []);
        if (evidence) forced.evidence = evidence;
        const rest = text.replace(/\b(?:one|1) (?:missing |valid |stale )?record\b/g, 'record');
        requireValid(!unsupportedCount.test(rest) && !rest.match(quantity), 'Change one location record. Try “a missing record” or “stale evidence”.');
    } else {
        if (preset === 'capacity') {
            const memory = pick(text.match(/\b(?:shared|private)\b/g) ?? []);
            if (memory) forced.memory = memory;
        }
        quantities(text, preset, forced);
    }
    return { forced, proposal: preview({ preset, controls: { ...missions[preset].example, ...forced } }) };
}

export function acceptProposal(response, constraints) {
    const proposed = preview(response);
    requireValid(proposed.preset === constraints.proposal.preset);
    for (const [key, value] of Object.entries(constraints.forced)) requireValid(proposed.controls[key] === value);
    return proposed;
}

export function transfer(proposal, storage, now = Date.now()) {
    const value = { preset: proposal.preset, controls: proposal.controls };
    preview(value);
    const packet = JSON.stringify({ value, time: now });
    requireValid(packet.length <= 2048);
    storage.setItem('mission-preview-v1', packet);
    if (storage.getItem('mission-preview-v1') !== packet) throw new Error('Storage unavailable.');
    return '/operations.html?mission=' + value.preset + '&from=assistant';
}
