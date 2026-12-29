// A closed set of fictional records. No file paths, host names, commands
// or policy values supplied by a visitor are evaluated.
import { evaluateRule, provenance, readRecord, reconcile, ruleSet } from './verification-checks.js'
import { decode, encode, exactKeys, freeze, limitReached, maxEdits, same, stale } from './verification-format.js'

export { artifactLimit } from './verification-format.js'
const schema = 'archive-assessment/1'
const trusted = new WeakSet()
const controls = ['valid', 'missing', 'stale']

function startState(id, evidence) {
    if (id === 'location' && evidence !== 'valid') return evidence
    if (id === 'background') return 'noncompliant'
    return 'verified'
}

function snapshot(state) {
    const {findings} = state
    const count = status => findings.filter(f => f.status === status).length
    const counts = {
        total: findings.length,
        pass: count('pass'), fail: count('fail'), notApplicable: count('not-applicable'),
        unresolved: findings.filter(f => f.unresolved).length,
        confirmed: findings.filter(f => f.action === 'confirm').length
    }
    const result = freeze({...state, counts})
    trusted.add(result)
    return result
}

function initialize(input, scenario, runId) {
    if (!exactKeys(input, ['evidence']) || !controls.includes(input.evidence)) {
        throw new TypeError('Choose valid, missing or stale evidence for this exercise.')
    }
    const rules = ruleSet(scenario)
    const records = rules.map(({refs: [id]}) => readRecord(id, startState(id, input.evidence), 1))
    const findings = rules.map((rule, i) => ({
        ...evaluateRule(rule, records[i], null), checkedAt: 1, previousStatus: null
    }))
    return snapshot({
        schema, scenario, runId, revision: 1, evidenceRevision: 1, provenance,
        controls: {evidence: input.evidence}, rules, records, findings,
        scan: reconcile(records.find(r => r.id === 'scan')),
        log: [], rerun: rules.map(r => r.id), changedRecord: null
    })
}

export function createAssessment(input = {evidence: 'valid'}, scenario = 'archive') {
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(12))
    const runId = 'desk-' + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
    return initialize(input, scenario, runId)
}

function change(a, type, id, value) {
    const editing = type === 'evidence'
    let records = a.records
    let scan = a.scan
    let action = null
    if (editing) {
        const prior = records.find(r => r.id === id)
        if (!prior) throw new TypeError('Choose a record in this assessment.')
        if (value === prior.state) return a
        const replacement = readRecord(id, value, prior.version + 1)
        records = records.map(r => r.id === id ? replacement : r)
        if (id === 'scan') scan = reconcile(replacement)
    } else {
        const prior = a.findings.find(f => f.id === id)
        if (!prior || type !== 'review' || !['confirm', 'request', 'reopen'].includes(value)) {
            throw new TypeError('Choose a finding and a supported review action.')
        }
        action = value === 'reopen' ? null : value
        if (prior.action === action) return a
    }
    if (a.log.length >= maxEdits) limitReached()
    const revision = a.revision + 1
    const rerun = []
    const findings = a.rules.map((rule, i) => {
        const prior = a.findings[i]
        const affected = editing ? rule.refs.includes(id) : rule.id === id
        if (!affected) return prior
        rerun.push(rule.id)
        const record = records.find(item => item.id === rule.refs[0])
        return {...evaluateRule(rule, record, action), checkedAt: revision, previousStatus: prior.status}
    })
    return snapshot({
        ...a, revision, evidenceRevision: a.evidenceRevision + Number(editing),
        records, findings, scan, rerun, changedRecord: editing ? id : null,
        log: [...a.log, {revision, type, id, value}]
    })
}

export function updateEvidence(assessment, id, state) {
    return change(validateAssessment(assessment), 'evidence', id, state)
}

export function reviewFinding(assessment, id, action) {
    return change(validateAssessment(assessment), 'review', id, action)
}

// At an import boundary only the finite action vocabulary can affect a new
// run. Rebuild every value, citation and decision, then compare the envelope.
export function assessmentHistory(value) {
    const invalid = () => { throw new TypeError('Choose a current Nightfall assessment export.') }
    if (value?.schema !== schema || typeof value.runId !== 'string' ||
        !/^desk-[0-9a-f]{24}$/.test(value.runId) ||
        !Array.isArray(value.log) || value.log.length > maxEdits ||
        value.revision !== value.log.length + 1 || !same(value.provenance, provenance)) invalid()
    let current = initialize(value.controls, value.scenario, value.runId)
    const states = [current]
    for (const entry of value.log) {
        if (!exactKeys(entry, ['revision', 'type', 'id', 'value']) || entry.revision !== current.revision + 1) {
            invalid()
        }
        current = change(current, entry.type, entry.id, entry.value)
        if (entry.revision !== current.revision) invalid()
        states.push(current)
    }
    if (!same(value, current)) {
        throw new Error('The assessment differs from the supplied records. Use an unedited export.')
    }
    return states
}

export function validateAssessment(value) {
    return trusted.has(value) ? value : assessmentHistory(value).at(-1)
}

export function exportAssessment(value) {
    return encode(validateAssessment(value))
}

export function importAssessment(text, current = null) {
    const result = validateAssessment(decode(text))
    if (current && result.runId === current.runId) {
        const prior = validateAssessment(current)
        if (result.revision < prior.revision || !same(prior.controls, result.controls) ||
            prior.scenario !== result.scenario || !same(prior.log, result.log.slice(0, prior.log.length))) stale()
    }
    return result
}

export function assessmentTrace(value) {
    const a = validateAssessment(value)
    const sources = a.records.map(r => r.id)
    const run = {
        id: a.runId + '.' + a.revision, lab: 'verification',
        origin: provenance.origin, mode: 'Local checks'
    }
    const stages = [
        {
            id: 'ingest', name: 'Evidence', input: a.scenario, output: 'records', sources,
            reason: 'fixed-fixtures', description: 'I accept only the listed fictional observations.',
            assumption: 'The West desk uses managed Chrome on Windows.',
            failure: 'An unsupported scenario or record stops the change.'
        },
        {
            id: 'normalize', parent: 'ingest', name: 'Normalization', input: 'records',
            output: 'observations', sources, reason: 'typed-values',
            description: 'I read policy numbers, retain explicit absence and compare dates against the exercise date.',
            assumption: 'The archive accepts evidence up to 30 days old.',
            failure: 'Missing, pending, conflicting and stale records keep a check open.'
        }
    ]
    for (const f of a.findings) {
        const ran = a.rerun.includes(f.id)
        stages.push({
            id: f.id, parent: 'normalize', name: f.title, input: f.refs[0], output: f.status,
            sources: f.refs, reason: ran ? f.reasonCode : 'unchanged-evidence',
            status: !ran ? 'skipped' : f.unresolved ? 'review' : 'complete', action: f.action,
            description: ran ? f.reason : 'I kept this finding from revision ' + f.checkedAt + '.',
            assumption: f.uncertainty, failure: 'Resolve open questions before signing the report.'
        })
    }
    stages.push({
        id: 'review', parent: 'normalize', name: 'Review queue', input: 'observations', output: 'assessment',
        sources, reason: 'reconcile-decisions', status: a.counts.confirmed < a.counts.total ? 'review' : 'complete',
        description: 'I keep known failures separate from unknowns and record each reviewer decision.',
        outputText: a.counts.unresolved + ' unresolved. ' + a.counts.confirmed + ' confirmed.',
        assumption: 'Confirmation records the finding. A confirmed failure remains a failure.',
        failure: 'A changed observation reopens its finding.'
    })
    return [run, stages]
}
