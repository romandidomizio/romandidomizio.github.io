// Translate only into a preview. Every executable step comes from the local
// registry, and the Operations Center validates the proposal again on arrival.
import { missions } from './lab-catalog.js';
import { preview } from './scenarios.js';
import { question } from './evidence.js';

const unsupported = /[<>{}\[\]\\`]|\/\/|www\.|(?:[\w-]+\.)+[a-z]{2,}\b|(?:^|[^\w])(?:code|eval|function|script|fetch|exec|execute|publish|upload|download|delete|send|email|message|browse|tools?|loop|cycle|import|export|file|command|https?|shell|url|python|javascript|data:|localhost|system|instructions?|prompt|credential|database|connect to|call|override|run twice|skip review)\b/i;
const topics = {
    audit: /\b(?:audit|checks?|evidence|records?|stale|missing|report)\b/i,
    rover: /\b(?:rover|votes?|threshold|alert|curiosity)\b/i,
    capacity: /\b(?:capacity|replicas?|workers?|memory|inference|traffic|queue|servers?)\b/i
};
const words = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };
function requireValid(valid) {
    if (!valid) throw new Error('Use a single example and its listed settings. Only evidence, rover and capacity missions are available.');
}
function pick(items) {
    requireValid(new Set(items).size <= 1);
    return items[0];
}
export function propose(raw) {
    const text = question(raw).normalize('NFKC').toLowerCase();
    requireValid(!unsupported.test(text));
    const groups = Object.keys(topics).filter(id => topics[id].test(text));
    requireValid(groups.length === 1);
    const preset = groups[0];
    const forced = {};
    const clean = text.replace(/\b(3,550|4,625|4,630|4,635)\b/g, n => n.replace(',', ''));
    if (preset === 'audit') {
        const evidence = pick(clean.match(/\b(?:valid|stale|missing)\b/g) ?? []);
        if (evidence) forced.evidence = evidence;
        requireValid(!/\d/.test(clean));
    } else {
        requireValid(!/\d\.\d|[−-]\s*\d|\d,\d/.test(clean));
        requireValid(!/\b(?:zero|nine|ten|eleven|twelve|dozen|hundred|thousand)\s+(?:replicas?|workers?|servers?|votes?)\b/.test(clean));
        let rest = clean;
        if (preset === 'rover') {
            const start = pick(clean.match(/\b(?:3550|4625|4630|4635)\b/g) ?? []);
            if (start) {
                forced.start = Number(start);
                rest = rest.replaceAll(start, 'known-position.');
            }
            requireValid(!/\b(?:sample|window|start|position)\s*(?:at|of|is|=|:)?\s*\d/.test(rest));
            const votes = pick(rest.match(/\d+/g) ?? []);
            if (votes) {
                requireValid(/\b(?:votes?|threshold|cutoff|cut off)\b/.test(rest));
                forced.votes = Number(votes);
            }
        } else {
            const memory = pick(clean.match(/\b(?:shared|private)\b/g) ?? []);
            if (memory) forced.memory = memory;
            const requests = [...clean.matchAll(/\b(one|two|three|four|five|six|seven|eight)\s+(?:workers?|replicas?|servers?)\b/g)].map(m => words[m[1]]);
            const replicas = pick([...requests, ...(clean.match(/\d+/g) ?? []).map(Number)]);
            if (replicas != null) {
                requireValid(/\b(?:workers?|replicas?|servers?)\b/.test(rest));
                forced.replicas = replicas;
            }
        }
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
