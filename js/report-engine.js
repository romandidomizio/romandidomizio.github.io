import {
    assessmentHistory, createAssessment, validateAssessment
} from './verification-engine.js'
import { decode, encode, exactKeys, freeze, limitReached, same, stale } from './verification-format.js'
import { choices, plan, section, selectDraft, verifyClaims } from './report-claims.js'

export { artifactLimit } from './verification-format.js'
const schema = 'archive-report/1'
const trusted = new WeakSet()
// A saved file can describe a source. Only an in-memory selection from
// the current page establishes that this page received a response.
const received = new WeakSet()
// Each revision replaces the summary and affected claims, even if the
// rendered text is identical. Only the untouched claims retain identity.
// Rebuilding an import replays this bookkeeping without trusting a file flag.
const selectedClaims = new WeakSet()
const maxSteps = 128

function difference(previous, state, source) {
    if (!previous) return null
    const prior = [previous.summary, ...previous.sections]
    const rows = []
    for (const next of [state.summary, ...state.sections]) {
        const before = prior.find(item => item.id === next.id)
        if (before === next) continue
        rows.push({
            id: next.id, title: next.title, before: before.claim.text, after: next.claim.text,
            wasApproved: before.approved, approved: next.approved
        })
    }
    return {source, from: previous.revision, to: state.revision, rows}
}

function finish(state, previous = null, source = null) {
    const {assessment: a, summary, sections} = state
    const verification = verifyClaims(a, summary, sections)
    const issues = []
    for (const finding of a.findings) {
        if (finding.unresolved) issues.push(finding.title + ' · ' + finding.reason)
        else if (finding.action !== 'confirm') issues.push('Confirm the finding for ' + finding.title + '.')
    }
    const signed = summary.approved && sections.every(s => s.approved)
    if (signed && issues.length) throw new Error('Outstanding evidence or reviewer decisions prevent signoff.')
    const result = freeze({
        ...state, evidenceRevision: a.evidenceRevision, verification, issues,
        status: signed ? 'final' : a.counts.unresolved ? 'blocked' : 'draft',
        canSign: !signed && !issues.length, diff: difference(previous, state, source)
    })
    trusted.add(result)
    return result
}

function build(assessment, draftId) {
    const [totals, ...findings] = plan(assessment)
    return finish({
        schema, scenario: assessment.scenario, runId: assessment.runId, draftId,
        revision: 1, initialRevision: assessment.revision, assessment,
        summary: section(totals), sections: findings.map(card => section(card)), mode: 'local', log: []
    })
}

export function createReport(assessment = createAssessment({evidence: 'valid'}, 'brief')) {
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(8))
    const draftId = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
    return build(validateAssessment(assessment), draftId)
}

function advance(report, event) {
    if (report.log.length >= maxSteps) limitReached()
    return {...report, revision: report.revision + 1, log: [...report.log, event]}
}

function extendsAssessment(before, after) {
    return before.runId === after.runId && before.scenario === after.scenario &&
        same(before.controls, after.controls) && same(before.log, after.log.slice(0, before.log.length))
}

export function reviseReport(value, updated) {
    const r = verifyReport(value)
    const a = validateAssessment(updated)
    if (!extendsAssessment(r.assessment, a)) stale()
    if (a.revision === r.assessment.revision) return r
    if (a.revision !== r.assessment.revision + 1) stale()

    const source = a.log.at(-1).id
    const [totals, ...cards] = plan(a)
    // Unrelated sections retain their exact text, order and approval.
    // Repeated edits back to the initial value still require fresh review.
    const sections = r.sections.map(prior => a.rerun.includes(prior.id) ?
        section(cards.find(card => card.id === prior.id)) : prior)
    return finish({
        ...advance(r, {type: 'revise', revision: a.revision}),
        assessment: a, sections, summary: section(totals)
    }, r, source)
}

export function signReport(value) {
    const r = verifyReport(value)
    if (r.status === 'final') return r
    if (!r.canSign) throw new Error('Resolve open evidence and confirm every finding before signing.')
    const approve = item => item.approved ? item : {...item, approved: true}
    return finish({
        ...advance(r, {type: 'sign'}), summary: approve(r.summary), sections: r.sections.map(approve)
    }, r, 'signoff')
}

// Bind each request to its assessment run, this report instance and the
// exact reviewer and evidence revisions. No provider can submit prose.
function revisionKey(r) {
    return [r.runId, r.draftId, r.assessment.revision, r.revision].join('.')
}

export function draftRequest(value) {
    const r = verifyReport(value)
    return {revision: revisionKey(r), statements: plan(r.assessment).map(choices)}
}

export function applyDraft(value, result, source) {
    const updated = selectWording(value, result, source)
    if (source !== undefined) received.add(updated.log.at(-1))
    return updated
}

function selectWording(value, result, source) {
    const current = verifyReport(value)
    if (source !== undefined && source !== 'fixture' && source !== 'service') stale()
    if (!exactKeys(result, ['revision', 'ids']) || result.revision !== revisionKey(current)) stale()
    const draft = selectDraft(plan(current.assessment), result.ids)
    for (const item of [draft.summary, ...draft.sections]) selectedClaims.add(item.claim)
    const step = {type: 'draft', ids: [...result.ids]}
    if (source !== undefined) step.source = source
    return finish({
        ...advance(current, step),
        ...draft, mode: 'assisted'
    }, current, 'draft')
}

export function verifyReport(value) {
    if (trusted.has(value)) return value
    const invalid = () => { throw new TypeError('Use a current, unedited Nightfall report export.') }
    if (value?.schema !== schema || typeof value.draftId !== 'string' ||
        !/^[0-9a-f]{16}$/.test(value.draftId) || !Array.isArray(value.log) ||
        value.log.length > maxSteps || value.revision !== value.log.length + 1 ||
        !Number.isInteger(value.initialRevision)) invalid()
    // Recompute the entire review history at an import boundary. In particular
    // an approval bit in a file cannot authorize an unconfirmed or stale finding.
    const states = assessmentHistory(value.assessment)
    const initial = states[value.initialRevision - 1]
    if (!initial) invalid()
    let current = build(initial, value.draftId)
    for (const step of value.log) {
        if (step?.type === 'revise' && exactKeys(step, ['type', 'revision']) &&
            step.revision === current.assessment.revision + 1 && states[step.revision - 1]) {
            current = reviseReport(current, states[step.revision - 1])
        } else if (step?.type === 'draft' && (exactKeys(step, ['type', 'ids']) ||
            exactKeys(step, ['type', 'ids', 'source']))) {
            // Older exports lack a source label. No file can attest to a live call.
            current = selectWording(current, {revision: revisionKey(current), ids: step.ids}, step.source)
        } else if (step?.type === 'sign' && exactKeys(step, ['type'])) {
            current = signReport(current)
        } else invalid()
    }
    if (!same(value, current)) {
        throw new Error('The report differs from its checked records and decisions. Use an unedited export.')
    }
    return current
}

export function exportReport(value) {
    return encode(verifyReport(value))
}

export function importReport(text, current = null) {
    const restored = verifyReport(decode(text))
    if (current && restored.runId === current.runId) {
        const r = verifyReport(current)
        if (restored.draftId !== r.draftId || restored.initialRevision !== r.initialRevision ||
            restored.revision < r.revision || !extendsAssessment(r.assessment, restored.assessment) ||
            !same(r.log, restored.log.slice(0, r.log.length))) stale()
    }
    return restored
}

export function wordingSource(value) {
    const report = verifyReport(value)
    const selection = report.log.findLast(step => step.type === 'draft')
    if (!selection) return {
        reason: 'local-wording', mode: 'Local generation', note: 'Local drafting rules.'
    }
    const source = selectionSource(selection)
    const statements = [report.summary, ...report.sections]
    const fresh = statements.filter(s => !selectedClaims.has(s.claim)).length
    if (!fresh) return source
    const count = fresh + ' of ' + statements.length
    return {
        reason: source.reason, mode: source.mode + ' then local revision (' + count + ')',
        note: source.note + ' Local rules have since regenerated ' + count +
            ' statements after edits or reviewer decisions.'
    }
}

function selectionSource(selection) {
    if (!received.has(selection)) return selection.source === 'fixture' ? {
        reason: 'fixture-replay', mode: 'Synthetic fixture replay', note: 'Replayed fixture wording from the saved file.'
    } : {
        reason: 'saved-selection', mode: 'Saved wording replay', note: 'Replayed wording from the saved file.'
    }
    return selection.source === 'fixture' ? {
        reason: 'synthetic-selection', mode: 'Synthetic provider fixture', note: 'Provider fixture checked locally.'
    } : {
        reason: 'provider-selection', mode: 'AI selection checked locally', note: 'AI-selected wording checked locally.'
    }
}

export function reportTrace(value) {
    const r = verifyReport(value)
    const a = r.assessment
    const sources = r.summary.claim.refs
    const wording = wordingSource(r)
    const run = {
        id: revisionKey(r), lab: 'report', origin: a.provenance.origin,
        mode: r.mode === 'local' ? 'Local generation and verification' : 'Local verification'
    }
    const steps = [
        {
            id: 'plan', name: 'Report plan', input: a.scenario, output: 'sections', sources,
            reason: 'check-coverage',
            description: 'I plan one section per finding and one summary of the current decisions.',
            assumption: 'Only the bounded fictional assessment can enter this report.',
            failure: 'An unrecognized assessment stops the draft.'
        },
        {
            id: 'select', parent: 'plan', name: 'Evidence selection', input: 'sections',
            output: 'references', sources, reason: 'rule-dependencies',
            description: 'Each rule selects its own record. The summary depends on every record.',
            assumption: 'An empty evidence slot can establish only that its record is missing.',
            failure: 'Missing, stale or conflicting observations keep the report open.'
        },
        {
            id: 'draft', parent: 'select', name: 'Drafting', input: 'references', output: 'claims', sources,
            reason: wording.reason, mode: wording.mode,
            description: r.mode === 'local' ? 'I generate each sentence from the checked status and its evidence.' :
                wording.note + ' The summary and each affected section are rebuilt locally. Signing alone preserves the wording.',
            assumption: 'A wording choice cannot change evidence, confirm findings or approve a report.',
            failure: 'Unlisted wording, omitted findings and stale revisions are rejected.'
        },
        {
            id: 'verify', parent: 'draft', name: 'Claim verification', input: 'claims', output: 'checked', sources,
            reason: 'match-source-records',
            description: 'I verify exact text, status, quantities and record IDs outside any model.',
            outputText: r.verification.claims + ' statements and ' + r.verification.citations + ' citations checked.',
            assumption: 'An unresolved observation can support a statement that review is still needed.',
            failure: 'Reject inconsistent drafts and leave the last verified result intact.'
        },
        {
            id: 'approval', parent: 'verify', name: 'Signoff', input: 'checked', output: r.status,
            sources, reason: r.status === 'final' ? 'signed' : 'review-required',
            status: r.status === 'final' ? 'complete' : r.status === 'blocked' ? 'blocked' : 'review',
            action: r.status === 'final' ? 'sign' : null, mode: 'Human decision',
            description: 'Resolve unknowns, confirm every finding and sign this revision explicitly.',
            assumption: 'Signing confirms the report. Known failures remain failures.',
            failure: 'An edit reopens the affected finding, totals and report approval.'
        }
    ]
    return [run, steps]
}
