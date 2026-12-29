import { catalogScans } from './verification-scans.js'
import { freeze } from './verification-format.js'

// Original comparisons of fixed fictional observations. Only the policy
// identifiers, expected settings and citations come from the public baseline.
const baseline = 'https://github.com/mitre/google-chrome-v2r6-stig-baseline/blob/' +
    'e091fa3b86bab2d5c31d219e8d62508889e99cf6/controls/'
export const provenance = freeze({
    origin: 'Nightfall Observatory · Independent demo with fictional records',
    execution: 'Local rule checks on supplied records and static analysis findings',
    version: 'nightfall.1', asOf: '2026-12-15',
    guide: 'Google Chrome for Windows STIG V2R6 · MITRE SAF profile 2.6.1',
    guideUrl: 'https://www.cyber.mil/stigs/downloads/',
    analyzer: catalogScans.analyzer + ' ' + catalogScans.version
})
freeze(catalogScans)

const policies = [
    {
        id: 'DTBC-0002', group: '221559', record: 'location', title: 'Location requests',
        key: 'DefaultGeolocationSetting', expected: 2, other: 3,
        requirement: 'The public desk must block location requests. The policy value must be 2.'
    },
    {
        id: 'DTBC-0011', group: '221567', record: 'passwords', title: 'Saved passwords',
        key: 'PasswordManagerEnabled', expected: 0, other: 1,
        requirement: 'The public desk must disable password saving. The policy value must be 0.'
    },
    {
        id: 'DTBC-0017', group: '221570', record: 'background', title: 'Background apps',
        key: 'BackgroundModeEnabled', expected: 0, other: 1,
        requirement: 'The public desk must stop background apps when Chrome closes. The policy value must be 0.'
    }
]

const rules = freeze([
    ...policies.map(p => ({
        id: p.id, title: p.title, kind: 'STIG', requirement: p.requirement, refs: [p.record],
        source: 'V-' + p.group + ' · SV-' + p.group + 'r615937_rule',
        sourceUrl: baseline + 'SV-' + p.group + '.rb'
    })),
    {
        id: 'ARCH-EXPORT', title: 'Catalog downloads', kind: 'Illustrative', refs: ['exports'],
        requirement: 'If the desk offers file downloads, a curator must review them first.',
        source: 'Fictional archive policy', sourceUrl: '/data/verification/archive-policy.txt'
    },
    {
        id: 'ARCH-LOG', title: 'Display logs', kind: 'Illustrative', refs: ['scan'],
        requirement: 'Keep review notes and observer aliases out of the public display log.',
        source: 'Fictional archive policy', sourceUrl: '/data/verification/archive-policy.txt'
    }
])

export function ruleSet(scenario) {
    if (scenario === 'archive') return rules
    if (scenario === 'brief') return rules.slice(0, 2)
    throw new TypeError('Choose the full archive or the two-check brief.')
}

function choices(id) {
    const states = id === 'scan' ?
        [['verified', 'Updated display'], ['repaired', 'Repaired display']] :
        id === 'exports' ?
            [['verified', 'No download feature'], ['enabled', 'Curator review required'],
                ['noncompliant', 'Downloads without review']] :
            [['verified', 'Required value'], ['noncompliant', 'Different value'],
                ['unset', 'Policy explicitly absent']]
    return [...states, ['pending', 'Awaiting verification'], ['stale', 'Older than 30 days'],
        ['conflict', 'Conflicting copies'], ['missing', 'Remove record']]
        .map(([value, label]) => ({value, label}))
}

function observations(id, state) {
    if (id === 'scan') {
        return {
            name: 'Catalog scan', source: provenance.analyzer + ' · Supplied offline results',
            primary: state === 'repaired' ? 'repaired' : 'after', alternate: 'repaired'
        }
    }
    if (id === 'exports') {
        return {
            name: 'Download inventory', source: 'Signed archive inventory',
            primary: state === 'enabled' ? 'review required' :
                state === 'noncompliant' ? 'unreviewed' : 'no downloads',
            alternate: 'unreviewed'
        }
    }
    const policy = policies.find(p => p.record === id)
    if (!policy) throw new TypeError('Choose an evidence record from this exercise.')
    return {
        name: policy.key, source: 'West desk · Managed Chrome on Windows',
        primary: state === 'unset' ? 'ABSENT' :
            String(state === 'noncompliant' ? policy.other : policy.expected),
        alternate: String(policy.other)
    }
}

// The exercise has separate slots for an absent observation and a complete
// record verifying a setting is absent. Only the latter can establish failure.
export function readRecord(id, state, version) {
    const options = choices(id)
    if (!options.some(item => item.value === state)) throw new TypeError('Choose a listed record state.')
    const {name, source, primary, alternate} = observations(id, state)
    const present = state !== 'missing'
    const observed = !present ? null : state === 'stale' ? '2026-10-31' : '2026-12-12'
    const ageDays = present ? (Date.parse(provenance.asOf) - Date.parse(observed)) / 86400000 : null
    const raw = !present ? [] : state === 'conflict' ? [primary, alternate] : [primary]
    const values = raw.map(value => /^[0-3]$/.test(value) ? Number(value) : value.toLowerCase())
    return freeze({
        id, name, source, state, options, present, observed, ageDays, version,
        verified: present && state !== 'pending',
        raw: present ? JSON.stringify(raw) : 'No record',
        normalized: present ? values.join(' / ') : 'Unknown',
        values
    })
}

// This fixture has at most one direct call per function and field. Line
// numbers can move without changing its identity. A repeated delivery is
// intentionally included to exercise deduplication of supplied results.
export function reconcile(record) {
    if (!record?.present || record.id !== 'scan' || record.values.length !== 1) return null
    const {analyzer, version, snapshots} = catalogScans
    const before = snapshots.before
    const after = snapshots[record.values[0]]
    const key = row => row.component + '.' + row.field
    const imported = after.findings.length ? [...after.findings, after.findings[0]] : []
    const old = new Map(before.findings.map(row => [key(row), row]))
    const current = new Map(imported.map(row => [key(row), row]))
    const items = [...new Set([...old.keys(), ...current.keys()])].map(id => {
        const prior = old.get(id)
        const next = current.get(id)
        const {component, field} = next ?? prior
        return {
            id, component, field, beforeLine: prior?.line ?? null, afterLine: next?.line ?? null,
            change: !prior ? 'new' : next ? 'persistent' : 'not-reported'
        }
    })
    return {
        analyzer, version, beforeUrl: before.url, afterUrl: after.url,
        beforeHash: before.sha256, afterHash: after.sha256,
        rawCount: imported.length, uniqueCount: current.size,
        duplicates: imported.length - current.size, items
    }
}

function result(status, reasonCode, reason, uncertainty) {
    return {status, reasonCode, reason, uncertainty}
}

function assess(rule, record) {
    if (!record.present) return result('missing', 'record-missing',
        'The record was removed. No observation remains.', 'Restore a current record before deciding.')
    if (!record.verified) return result('pending', 'verification-pending',
        'The observation is waiting for verification.', 'The displayed value is provisional.')
    if (record.ageDays > 30) return result('stale', 'expired-record',
        'The record is ' + record.ageDays + ' days old. The demo limit is 30 days.',
        'A current observation could change the result.')
    if (new Set(record.values).size !== 1) return result('conflict', 'inconsistent-records',
        'Two supplied observations disagree.', 'Resolve the conflicting copies before deciding.')
    const [value] = record.values
    if (rule.id === 'ARCH-EXPORT') {
        if (value === 'no downloads') return result('not-applicable', 'no-export-feature',
            'The signed inventory says this desk has no download feature.',
            'Recheck the inventory if downloads are enabled.')
        return value === 'review required' ?
            result('pass', 'curator-gate', 'The inventory requires curator review before download.',
                'The record describes the workflow. It cannot prove every review took place.') :
            result('fail', 'missing-curator-gate', 'The inventory permits downloads without review.',
                'A curator needs to check how downloads are released.')
    }
    if (rule.id === 'ARCH-LOG') {
        const current = reconcile(record).uniqueCount
        return current ?
            result('review', 'inspect-static-findings',
                current + ' distinct calls use restricted fields. Inspect the supplied lines.',
                'A static pattern alone cannot establish what reached a public screen.') :
            result('pass', 'pattern-absent', 'The repaired fixture contains no matching direct calls.',
                'This check cannot follow aliases or indirect data flows.')
    }
    const policy = policies.find(p => p.id === rule.id)
    const ok = value === policy.expected
    const explanation = value === 'absent' ? 'The record confirms the policy is unset.' :
        'The observed value is ' + value + '. The required value is ' + policy.expected + '.'
    return result(ok ? 'pass' : 'fail', ok ? 'policy-match' : 'policy-mismatch', explanation,
        'Only the supplied policy observation was checked. Runtime behavior is untested.')
}

export function evaluateRule(rule, record, action) {
    if (rule.refs[0] !== record.id || ![null, 'confirm', 'request'].includes(action)) {
        throw new TypeError('Check the rule, evidence and reviewer choice.')
    }
    const base = assess(rule, record)
    const decided = ['pass', 'fail', 'not-applicable']
    const canConfirm = decided.includes(base.status) || base.reasonCode === 'inspect-static-findings'
    let outcome = base
    if (action === 'confirm') {
        if (!canConfirm) throw new Error('Resolve the evidence before confirming this finding.')
        if (base.status === 'review') outcome = result('fail', 'pattern-confirmed',
            'The reviewer confirmed restricted fields in the supplied logging calls.',
            'This records a code finding. Exposure at runtime is unknown.')
    }
    if (action === 'request' && canConfirm) {
        outcome = result('review', 'reviewer-request', 'A reviewer asked for more evidence. ' + base.reason,
            'The decision stays open until the reviewer confirms it or withdraws the request.')
    }
    return {
        id: rule.id, title: rule.title, refs: rule.refs, action, canConfirm,
        unresolved: !decided.includes(outcome.status), ...outcome
    }
}
