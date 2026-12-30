import { evaluateRule, readRecord, ruleSet } from './verification-checks.js'
import { exactKeys } from './verification-format.js'

// Identical normalization and rule work for the main thread and each worker.
// Jobs contain only the bounded IDs and choices from a validated assessment.
export function runBatch(job) {
    if (!exactKeys(job, ['scenario', 'items', 'batch']) || !Number.isInteger(job.batch) ||
        job.batch < 1 || job.batch > 64 || !Array.isArray(job.items) ||
        job.items.length < 1 || job.items.length > 5) throw new TypeError('Invalid check batch.')
    const rules = ruleSet(job.scenario)
    const tasks = job.items.map(item => {
        if (!exactKeys(item, ['id', 'state', 'action'])) throw new TypeError('Invalid check input.')
        const rule = rules.find(r => r.id === item.id)
        if (!rule) throw new TypeError('Rule outside the current scenario.')
        return {rule, state: item.state, action: item.action}
    })
    return Array.from({length: job.batch}, () => tasks.map(({rule, state, action}) =>
        evaluateRule(rule, readRecord(rule.refs[0], state, 1), action)))
}
