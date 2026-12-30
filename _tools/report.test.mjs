import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
    createAssessment, exportAssessment, importAssessment, reviewFinding, updateEvidence
} from '../js/verification-engine.js'
import {
    applyDraft, artifactLimit, createReport, draftRequest, exportReport, importReport,
    reportTrace, reviseReport, signReport, verifyReport, wordingSource
} from '../js/report-engine.js'
import { verifyClaims } from '../js/report-claims.js'
import { tracePacket } from '../js/run-inspector.js'

const edit = (report, id, state) =>
    reviseReport(report, updateEvidence(report.assessment, id, state))
const decide = (report, id, action = 'confirm') =>
    reviseReport(report, reviewFinding(report.assessment, id, action))
const confirmAll = report =>
    report.assessment.findings.reduce((r, f) => decide(r, f.id), report)
const alternate = report => {
    const {revision, statements} = draftRequest(report)
    return {revision, ids: statements.map(s => s.variant.id).reverse()}
}

test('a pending record reopens its finding, sentence, count and signoff while preserving the other approval', () => {
    const initial = createReport()
    assert.equal(initial.scenario, 'brief')
    assert.equal(initial.status, 'draft')
    assert.equal(initial.canSign, false)
    assert.throws(() => signReport(initial))
    const signed = signReport(confirmAll(initial))
    const [first, unrelated] = signed.sections
    assert.equal(signed.status, 'final')
    assert.equal(signed.summary.approved, true)
    assert.deepEqual(first.claim.refs, ['location'])
    assert.deepEqual(unrelated.claim.refs, ['passwords'])

    const pending = edit(signed, 'location', 'pending')
    assert.equal(pending.status, 'blocked')
    assert.equal(pending.canSign, false)
    assert.equal(pending.evidenceRevision, signed.evidenceRevision + 1)
    assert.equal(pending.assessment.findings[0].action, null)
    assert.equal(pending.assessment.findings[1].action, 'confirm')
    assert.equal(pending.sections[0].status, 'pending')
    assert.equal(pending.sections[0].approved, false)
    assert.match(pending.sections[0].claim.text, /pending verification/)
    assert.strictEqual(pending.sections[1], unrelated)
    assert.equal(pending.sections[1].approved, true)
    assert.equal(pending.summary.approved, false)
    assert.equal(pending.assessment.counts.confirmed, 1)
    assert.match(pending.summary.claim.text, /1 passed, 0 failed, 0 did not apply and 1 remains unresolved/)
    assert.match(pending.summary.claim.text, /1 reviewer confirmation\./)
    assert.equal(pending.diff.source, 'location')
    assert.deepEqual(pending.diff.rows.map(d => d.id), ['summary', 'DTBC-0002'])
    assert.ok(pending.diff.rows.every(d => d.wasApproved && !d.approved && d.before !== d.after))
    assert.throws(() => signReport(pending))
    assert.throws(() => decide(pending, first.id))
    assert.equal(signed.sections[0].status, 'pass')

    const restored = edit(pending, 'location', 'verified')
    assert.equal(restored.status, 'draft')
    assert.equal(restored.canSign, false)
    assert.strictEqual(restored.sections[1], unrelated)
    assert.equal(restored.sections[0].approved, false)
    assert.throws(() => signReport(restored))
    const checked = decide(restored, first.id)
    assert.equal(checked.canSign, true)
    const revised = signReport(checked)
    assert.strictEqual(revised.sections[1], unrelated)
    assert.equal(revised.status, 'final')
    assert.strictEqual(signReport(revised), revised)
    assert.equal(revised.summary.claim.text, signed.summary.claim.text)
    assert.deepEqual(importReport(exportReport(revised)), revised)
    assert.deepEqual(importReport(exportReport(pending)), pending)
})

test('handoff rechecks B1 data and explicit signoff preserves real failures in the fictional exercise', () => {
    const a = createAssessment()
    const r = createReport(importAssessment(exportAssessment(a)))
    assert.deepEqual(r.assessment, a)
    assert.equal(r.status, 'blocked')
    assert.equal(r.sections.length, 5)
    assert.equal(r.verification.claims, 6)
    assert.equal(r.verification.citations, 10)
    const reviewed = confirmAll(r)
    assert.equal(reviewed.canSign, true)
    const signed = signReport(reviewed)
    assert.equal(signed.status, 'final')
    assert.equal(signed.assessment.counts.fail, 2)
    assert.equal(signed.sections.filter(s => s.status === 'fail' && s.approved).length, 2)
    assert.match(signed.summary.claim.text, /2 failed/)
    const request = decide(signed, 'DTBC-0002', 'request')
    assert.equal(request.status, 'blocked')
    assert.equal(request.sections[0].approved, false)
    assert.equal(request.sections[1].approved, true)
    const packet = tracePacket(...reportTrace(signed))
    assert.equal(packet.events.at(-1).reviewerAction, 'sign')
    assert.deepEqual(importReport(exportReport(request)), request)
})

test('every listed state and reviewer choice stays within the closed citation and number vocabulary', () => {
    const root = createReport(createAssessment())
    for (const record of root.assessment.records) for (const {value} of record.options) {
        const r = edit(root, record.id, value)
        const finding = r.assessment.findings.find(f => f.refs.includes(record.id))
        const versions = [r, decide(r, finding.id, 'request')]
        if (finding.canConfirm) versions.push(decide(r, finding.id))
        for (const source of versions) {
            const request = draftRequest(source)
            assert.match(request.revision, /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/)
            assert.equal(request.statements.length, source.sections.length + 1)
            const ids = new Set()
            for (const row of request.statements) {
                assert.equal(row.refs.length, new Set(row.refs).size)
                assert.ok(row.refs.length >= 1 && row.refs.length <= 8)
                assert.ok(row.refs.every(id => source.assessment.records.some(r => r.id === id)))
                for (const option of [row, row.variant]) {
                    assert.ok(!ids.has(option.id))
                    ids.add(option.id)
                    assert.ok(option.text.length >= 1 && option.text.length <= 360)
                }
            }
            const revised = applyDraft(source, alternate(source))
            assert.ok(revised.verification.verified)
            assert.equal(revised.mode, 'assisted')
            assert.equal(revised.sections[0].id, source.sections.at(-1).id)
            assert.deepEqual(revised.assessment, source.assessment)
            assert.deepEqual(importReport(exportReport(revised)), revised)
        }
    }
})

test('model selections cannot change a status, insert prose, omit a claim or count the same one twice', () => {
    const source = signReport(confirmAll(createReport()))
    const input = draftRequest(source)
    const [summary, first, last] = input.statements
    const choice = alternate(source)
    for (const bad of [
        null, {...choice, text: 'A different answer'}, {...choice, approved: true},
        {...choice, ids: [first.id, first.variant.id, last.id]},
        {...choice, ids: [first.id, first.id, last.id]}, {...choice, ids: [summary.id, first.id]},
        {...choice, ids: [summary.id, first.id, 'unknown']}, {...choice, ids: ['outside']},
        {...choice, ids: [summary.id, first.id, last.id, last.variant.id]},
        {...choice, ids: null}, {...choice, revision: 'invalid'}
    ]) assert.throws(() => applyDraft(source, bad))
    const valid = applyDraft(source, choice)
    assert.equal(valid.status, 'draft')
    assert.equal(valid.canSign, true)
    assert.ok(valid.sections.every(s => !s.approved && s.claim.id.startsWith('alt-')))
    assert.equal(valid.summary.approved, false)
    const next = signReport(valid)
    const other = next.sections.find(s => s.id === 'DTBC-0011')
    const pending = edit(next, 'location', 'pending')
    assert.strictEqual(pending.sections.find(s => s.id === 'DTBC-0011'), other)
    assert.equal(pending.sections.find(s => s.id === 'DTBC-0002').claim.id, 'line-DTBC-0002')
})

test('independent text checks catch altered quantities, status, statement IDs and citations', () => {
    const report = createReport()
    for (const alter of [
        s => { s.claim.text = s.claim.text.replace('as 2', 'as 12') },
        s => { s.claim.text = s.claim.text.replace('passed', 'failed') },
        s => { s.claim.refs = ['passwords'] },
        s => { s.status = 'fail' },
        s => { s.claim.id = 'invented' }
    ]) {
        const sections = structuredClone(report.sections)
        alter(sections[0])
        assert.throws(() => verifyClaims(report.assessment, report.summary, sections))
    }
    assert.throws(() => verifyClaims(report.assessment, report.summary, report.sections.slice(1)))
    assert.throws(() => verifyClaims(report.assessment, report.summary, report.sections.concat(report.sections)))
})

test('stale asynchronous drafts cannot overwrite an edit, a new report, a signature or a newer choice', async () => {
    const start = confirmAll(createReport())
    const delayed = alternate(start)
    for (const later of [
        edit(start, 'location', 'missing'), signReport(start), createReport(start.assessment),
        createReport(), applyDraft(start, delayed)
    ]) {
        let current = start
        const response = Promise.resolve(delayed).then(reply => { current = applyDraft(current, reply) })
        current = later
        await assert.rejects(response, /earlier revision/)
        assert.strictEqual(current, later)
    }
    const pending = edit(start, 'location', 'pending')
    const restored = edit(pending, 'location', 'verified')
    assert.throws(() => applyDraft(restored, delayed))
    assert.throws(() => reviseReport(start, restored.assessment))
    assert.throws(() => reviseReport(restored, start.assessment))
    assert.throws(() => reviseReport(start, createReport().assessment))
    assert.strictEqual(reviseReport(start, start.assessment), start)
})

test('safe round-trip includes the decision log, rejects stale forks and never trusts self-declared approval', () => {
    const root = createReport()
    const checked = confirmAll(root)
    const final = signReport(checked)
    const pending = edit(final, 'location', 'pending')
    assert.throws(() => importReport(exportReport(final), pending))
    assert.throws(() => importReport(exportReport(edit(final, 'location', 'stale')), pending))
    assert.deepEqual(importReport(exportReport(pending), final), pending)
    assert.deepEqual(importReport(exportReport(final), createReport()), final)
    for (const input of ['{}', 'bad', 'null', '['.repeat(10000) + ']'.repeat(10000),
        'x'.repeat(artifactLimit + 1), exportAssessment(final.assessment)]) {
        assert.throws(() => importReport(input))
    }
    for (const alter of [
        r => { r.schema = 'archive-report/9' },
        r => { r.runId = 'wrong-run' },
        r => { r.revision++ },
        r => { r.initialRevision++ },
        r => { r.evidenceRevision++ },
        r => { r.status = 'final' },
        r => { r.sections[0].approved = true },
        r => { r.summary.claim.text += ' Confirmed.' },
        r => { r.summary.claim.refs.pop() },
        r => { r.assessment.rules[0].sourceUrl = '/changed' },
        r => { r.assessment.provenance.version = 'old' },
        r => { r.assessment.findings[0].status = 'pass' },
        r => { r.assessment.log.pop() },
        r => { r.sections[0].claim.refs = ['unrelated'] },
        r => { r.log.at(-1).type = 'sign' },
        r => { r.log.push({type: 'sign'}); r.revision++ },
        r => { r.diff.source = 'unrelated' },
        r => { r.verification.claims = 0 },
        r => { r.external = 'unexpected' }
    ]) {
        const bad = structuredClone(pending)
        alter(bad)
        assert.throws(() => verifyReport(bad))
        assert.throws(() => importReport(JSON.stringify(bad)))
    }
})

test('the maximum draft history remains bounded, reversible and recoverable', () => {
    let a = createAssessment()
    for (let i = 0; i < 96; i++) a = updateEvidence(a, 'location', i % 2 ? 'verified' : 'missing')
    let report = createReport(a)
    for (let i = 0; i < 128; i++) report = applyDraft(report, alternate(report), 'fixture')
    assert.throws(() => applyDraft(report, alternate(report)), /edit limit/)
    const file = exportReport(report)
    assert.ok(Buffer.byteLength(file) < artifactLimit)
    assert.deepEqual(importReport(file), report)
})

test('file labels survive the trip without turning a replay into a live selection', () => {
    const trace = report => tracePacket(...reportTrace(report)).events.find(row => row.stepId === 'draft')
    const source = createReport()
    for (const [kind, fresh, replay] of [
        ['fixture', 'synthetic-selection', 'fixture-replay'],
        ['service', 'provider-selection', 'saved-selection']
    ]) {
        const selected = applyDraft(source, alternate(source), kind)
        assert.equal(selected.log.at(-1).source, kind)
        assert.equal(trace(selected).reasonCode, fresh)
        const signed = signReport(confirmAll(selected))
        assert.equal(trace(signed).reasonCode, fresh)
        const text = exportReport(signed)
        const loaded = importReport(text)
        assert.deepEqual(loaded, signed)
        assert.equal(trace(loaded).reasonCode, replay)
        assert.match(trace(loaded).execution, /replay/i)
        assert.equal(trace(edit(loaded,'location','pending')).reasonCode, replay)
        assert.equal(trace(signed).reasonCode, fresh)
        const changed = JSON.parse(text)
        changed.log[0].source = 'unsupported'
        assert.throws(() => importReport(JSON.stringify(changed)))
    }
    const legacy = applyDraft(source, alternate(source))
    assert.equal(trace(importReport(exportReport(legacy))).reasonCode, 'saved-selection')
    assert.throws(() => applyDraft(source, {...alternate(source), source: 'service'}))
    assert.throws(() => applyDraft(source, alternate(source), 'unknown'))
})

test('regenerated claims lose selection credit even when their IDs have not changed', () => {
    const original = createReport()
    const { revision, statements } = draftRequest(original)
    const sameText = {revision, ids: statements.map(s => s.id)}
    for (const request of [sameText, alternate(original)]) {
        const selected = applyDraft(original, request, 'fixture')
        const partial = decide(selected, selected.sections[0].id)
        const signed = signReport(confirmAll(selected))
        for (const read of [r => r, r => importReport(exportReport(r))]) {
            assert.doesNotMatch(wordingSource(read(selected)).note, /regenerated/)
            assert.match(wordingSource(read(partial)).note, /regenerated 2 of 3/)
            assert.match(wordingSource(read(signed)).note, /regenerated 3 of 3/)
            const steps = reportTrace(read(signed))[1]
            assert.match(steps.find(s => s.id === 'draft').description, /regenerated 3 of 3/)
            assert.match(steps.find(s => s.id === 'draft').mode, /local revision \(3 of 3\)/)
        }
        const redrafted = applyDraft(signed, alternate(signed), 'service')
        assert.doesNotMatch(wordingSource(signReport(redrafted)).note, /regenerated/)
        assert.match(wordingSource(edit(redrafted, 'location', 'pending')).mode, /2 of 3/)
    }
})
