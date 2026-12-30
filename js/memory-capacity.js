// The adapter carries only validated values into a fresh simulation. No text,
// external links, model choices or arbitrary actions cross the boundary.
import { record } from './inference-fields.js';
import { simulateInference } from './inference-engine.js';
import { runMemory } from './memory-engine.js';

function replicas(value) {
    if (!Number.isSafeInteger(value) || value < 1 || value > 8) {
        throw new RangeError('Choose one to eight local workers.');
    }
    return value;
}

// Walk the bounded, fresh replay rather than recursing through visitor input.
function matches(provided, expected) {
    if (expected === null || typeof expected !== 'object') return provided === expected;
    if (Array.isArray(expected)) {
        if (!Array.isArray(provided) || provided.length !== expected.length ||
            Reflect.ownKeys(provided).length !== expected.length + 1) return false;
    } else if (!record(provided) || Reflect.ownKeys(provided).length !== Object.keys(expected).length) {
        return false;
    }
    return Object.keys(expected).every(key => Object.hasOwn(provided, key) && matches(provided[key], expected[key]));
}

function verdict(plan) {
    const name = plan.config.strategy === 'self' ? 'Local' : 'Hybrid';
    if (plan.status === 'met') return name + ' met every target.';
    const misses = [];
    if (plan.stats.completed !== plan.stats.arrivals) misses.push('completion');
    if (plan.stats.p95Ms > plan.config.targetMs) misses.push('latency');
    if (!plan.costs.withinBudget) misses.push('cost');
    return name + ' missed the ' + new Intl.ListFormat('en').format(misses) +
        (misses.length === 1 ? ' target.' : ' targets.');
}

function plansFor(memory, requested) {
    const { constraint } = memory;
    const header = { schema: 'capacity-mission/1', requested, memory, constraint };
    if (!constraint) {
        return { ...header, status: 'blocked', applied: null, limited: false, plans: [],
            reason: 'No verified capacity handoff. ' + memory.recommendation.summary };
    }
    const applied = Math.min(requested, constraint.maxReplicas);
    const limited = applied < requested;
    const { budgetUsd, targetMs } = constraint;
    const plans = ['self', 'hybrid'].map(strategy => simulateInference({
        strategy, replicas: applied, seed: memory.config.seed, budgetUsd, targetMs, outage: true, recover: true
    }));
    const allocation = limited ? 'The current allocation reduces the request from ' + requested + ' to ' + applied + ' workers.' :
        'The request fits the verified allocation of up to ' + constraint.maxReplicas + ' workers.';
    const reason = plans.map(verdict).join(' ') + ' ' + allocation;
    return { ...header, status: 'ready', reason, applied, limited, plans };
}

export function applyCapacity(library, memoryResult, requested) {
    replicas(requested);
    if (!record(memoryResult) || memoryResult.schema !== 'memory/1' || !record(memoryResult.config)) {
        throw new TypeError('Expected a version 1 memory result.');
    }
    const fresh = runMemory(library, memoryResult.config);
    if (!matches(memoryResult, fresh)) throw new TypeError('The handoff differs from its replay. Run retrieval again.');
    return plansFor(fresh, requested);
}

export function compareRecoveryPlans(library, controls) {
    if (!record(controls) || Reflect.ownKeys(controls).length !== 2 ||
        !Object.hasOwn(controls, 'replicas') || !Object.hasOwn(controls, 'memory') ||
        !['private', 'shared'].includes(controls.memory)) {
        throw new TypeError('Provide a bounded worker count and a private or shared memory choice.');
    }
    const requested = replicas(controls.replicas);
    // This mission isolates the memory setting. Explicit handoffs are available
    // in the standalone lab, where they can rescue a private allocation.
    const memory = runMemory(library, { memory: controls.memory, handoffs: false });
    return plansFor(memory, requested);
}
