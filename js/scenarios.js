// Only these short, acyclic chains may run. The assistant can propose a
// registered preset and bounded controls. It cannot add a step or execute one.
import { labs, missions } from './lab-catalog.js';
import { decode, exactKeys, freeze, same } from './verification-format.js';
import { seedGenerator } from './lab-ui.js';

export const scenarioBytes = 4096;
export const stepTimeout = 10000;
const schema = 'decision-scenario/1';
freeze(missions);
freeze(labs);

function valid(ok) {
    if (!ok) throw new Error('Choose a current preset and its listed controls, in the displayed order. No other steps or data sources are accepted.');
}
function control(record, key, value) {
    const spec = record.controls[key];
    if (Array.isArray(spec)) valid(spec.includes(value));
    else valid(Number.isSafeInteger(value) && value >= spec.min && value <= spec.max);
}

export function preview(value) {
    valid(exactKeys(value, ['preset', 'controls']) && typeof value.preset === 'string' && Object.hasOwn(missions, value.preset));
    const mission = missions[value.preset];
    const keys = Object.keys(mission.controls);
    valid(exactKeys(value.controls, keys));
    for (const key of keys) control(mission, key, value.controls[key]);
    return plan(value.preset, value.controls);
}

export function plan(preset, controls, { seed = 42, review = true, compare = true, chain = true } = {}) {
    valid(typeof preset === 'string' && Object.hasOwn(missions, preset) && typeof chain === 'boolean');
    const m = missions[preset];
    return validatePlan({ schema, preset, source: m.input, controls: controls ?? m.example,
        steps: m.steps.slice(0, chain ? 2 : 1), review: review && chain, compare, seed });
}

export function validatePlan(value) {
    valid(exactKeys(value, ['schema', 'preset', 'source', 'steps', 'controls', 'review', 'compare', 'seed']));
    const { preset, source, steps, controls, seed, review, compare } = value;
    valid(value.schema === schema && typeof preset === 'string' && Object.hasOwn(missions, preset));
    const m = missions[preset];
    valid(source === m.input && Array.isArray(steps) && [1, 2].includes(steps.length) &&
        same(steps, m.steps.slice(0, steps.length)));
    valid(Number.isSafeInteger(seed) && seed >= 0 && seed <= 999999);
    valid(typeof review === 'boolean' && typeof compare === 'boolean' && (steps.length === 2 || !review));
    valid(exactKeys(controls, Object.keys(m.controls)));
    for (const key of Object.keys(m.controls)) control(m, key, controls[key]);
    return freeze({ schema, preset, source, steps: [...steps], controls: { ...controls }, review, compare, seed });
}

export function importPlan(text) {
    if (typeof text !== 'string' || text.length > scenarioBytes || new TextEncoder().encode(text).length > scenarioBytes) {
        throw new Error('Choose a scenario JSON file of 4 KiB or less.');
    }
    // The schema needs just one object, one control object and one array.
    if ((text.match(/[[{]/g) || []).length !== 3) throw new Error('Unexpected nesting. Use an original scenario file.');
    const saved = decode(text);
    valid(saved?.schema === 'decision-scenario-file/1');
    const { origin, execution, purpose, ...fields } = saved;
    const checked = validatePlan({ ...fields, schema });
    valid(same(saved, file(checked)));
    return checked;
}

// A saved plan describes the selected steps. Results and traces describe
// only those that produced output, even at a checkpoint in a longer plan.
export function planInfo(checked, count = checked.steps.length) {
    const mission = missions[checked.preset];
    return count < 2 ? { ...labs[checked.steps[0]], limits: mission.firstLimits } : mission;
}

export function resultInfo({ plan, events }) {
    const info = planInfo(plan, events.length);
    if (events.length === 2 && plan.preset === 'capacity' && events[1].rows.every(r => r.state === 'blocked')) {
        return { ...info, execution: 'Vector retrieval · Simulation withheld' };
    }
    return info;
}

function file(checked) {
    const info = planInfo(checked);
    return { ...checked, schema: 'decision-scenario-file/1', origin: info.origin,
        execution: info.execution, purpose: 'Independent portfolio demo · Settings only' };
}
export function exportPlan(value) { return JSON.stringify(file(validatePlan(value))); }

export function variant(value) {
    const current = validatePlan(value);
    const c = { ...current.controls };
    if (current.preset === 'audit') c.evidence = c.evidence === 'valid' ? 'missing' : 'valid';
    if (current.preset === 'capacity') c.memory = c.memory === 'shared' ? 'private' : 'shared';
    if (current.preset === 'rover') c.votes += c.votes === 200 ? -1 : 1;
    return validatePlan({ ...current, controls: c });
}

export function sampled(preset, seed) {
    const random = seedGenerator(seed);
    const p = plan(preset, undefined, { seed });
    const controls = {};
    for (const [key, spec] of Object.entries(missions[preset].controls)) {
        controls[key] = Array.isArray(spec) ? spec[Math.floor(random() * spec.length)] :
            spec.min + Math.floor(random() * (spec.max - spec.min + 1));
    }
    return validatePlan({ ...p, controls });
}

export function changes(a, b) {
    const first = validatePlan(a), second = validatePlan(b);
    if (first.preset !== second.preset) return ['Source · ' + missions[first.preset].source + ' → ' + missions[second.preset].source];
    const fields = p => ({ ...p.controls, seed: p.seed, steps: p.steps.length, comparison: p.compare, checkpoint: p.review });
    const prev = fields(first), next = fields(second);
    return Object.keys(next).filter(k => prev[k] !== next[k]).map(k => `${k} · ${prev[k]} → ${next[k]}`);
}
