import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Worker } from 'node:worker_threads'
import { benchmarkAssessment } from '../js/verification-benchmark.js'
import { evaluateRule } from '../js/verification-checks.js'
import {
    artifactLimit, assessmentTrace, createAssessment, exportAssessment, importAssessment,
    reviewFinding, updateEvidence, validateAssessment
} from '../js/verification-engine.js'
import { tracePacket } from '../js/run-inspector.js'
import { catalogScans } from '../js/verification-scans.js'

const find = (a, id) => a.findings.find(f => f.id === id)
const fresh = () => createAssessment()

test('the West desk exposes three pinned policy comparisons and separates illustrative rules', () => {
    const a = fresh()
    assert.deepEqual(a.counts, {total: 5, pass: 2, fail: 1, notApplicable: 1, unresolved: 1, confirmed: 0})
    assert.deepEqual(a.rules.map(r => r.kind), ['STIG', 'STIG', 'STIG', 'Illustrative', 'Illustrative'])
    const expected = [
        ['DTBC-0002', '221559', 'DefaultGeolocationSetting', 2],
        ['DTBC-0011', '221567', 'PasswordManagerEnabled', 0],
        ['DTBC-0017', '221570', 'BackgroundModeEnabled', 0]
    ]
    for (const [id, number, key, value] of expected) {
        const rule = a.rules.find(r => r.id === id)
        assert.ok(rule.source.includes('SV-' + number + 'r615937_rule'))
        assert.ok(rule.sourceUrl.endsWith('/controls/SV-' + number + '.rb'))
        const record = a.records.find(r => r.name === key)
        const ok = updateEvidence(a, record.id, 'verified')
        assert.deepEqual(ok.records.find(r => r.id === record.id).values, [value])
        assert.equal(find(ok, id).status, 'pass')
        for (const state of ['noncompliant', 'unset']) {
            const invalid = updateEvidence(a, record.id, state)
            assert.equal(find(invalid, id).status, 'fail')
        }
    }
})

test('one change rechecks only dependent IDs, invalidates the matching review and records the delta', () => {
    let a = reviewFinding(fresh(), 'DTBC-0002', 'confirm')
    a = reviewFinding(a, 'DTBC-0011', 'confirm')
    const next = updateEvidence(a, 'location', 'pending')
    assert.deepEqual(next.rerun, ['DTBC-0002'])
    assert.equal(next.evidenceRevision, 2)
    assert.equal(next.revision, 4)
    assert.equal(next.records[0].version, 2)
    assert.equal(next.changedRecord, 'location')
    assert.equal(find(next, 'DTBC-0002').previousStatus, 'pass')
    assert.equal(find(next, 'DTBC-0002').action, null)
    assert.equal(find(next, 'DTBC-0011').action, 'confirm')
    for (let i = 1; i < a.findings.length; i++) {
        assert.strictEqual(next.findings[i], a.findings[i])
        assert.strictEqual(next.records[i], a.records[i])
    }
    assert.strictEqual(next.scan, a.scan)
    assert.strictEqual(updateEvidence(next, 'location', 'pending'), next)
    assert.deepEqual(next.log.at(-1), {revision: 4, type: 'evidence', id: 'location', value: 'pending'})
    assert.equal(find(a, 'DTBC-0002').action, 'confirm')
    assert.throws(() => { next.findings[0].status = 'pass' }, TypeError)
    assert.deepEqual(importAssessment(exportAssessment(next)), next)
})

test('missing, pending, inconsistent and expired observations cannot be approved as passes', () => {
    const a = fresh()
    for (const rule of a.rules) for (const state of ['missing', 'pending', 'conflict', 'stale']) {
        const result = updateEvidence(a, rule.refs[0], state)
        const finding = find(result, rule.id)
        assert.equal(finding.status, state)
        assert.equal(finding.unresolved, true)
        assert.equal(finding.canConfirm, false)
        assert.equal(finding.refs[0], rule.refs[0])
        assert.ok(finding.reason && finding.uncertainty)
        assert.throws(() => reviewFinding(result, rule.id, 'confirm'))
        const escalate = reviewFinding(result, rule.id, 'request')
        assert.equal(find(escalate, rule.id).status, state)
        assert.equal(find(escalate, rule.id).action, 'request')
    }
    const record = a.records[0]
    assert.equal(evaluateRule(a.rules[0], {...record, ageDays: 30}, null).status, 'pass')
    assert.equal(evaluateRule(a.rules[0], {...record, ageDays: 31}, null).status, 'stale')
    assert.equal(updateEvidence(a, 'location', 'stale').records[0].ageDays, 45)
})

test('a signed exclusion differs from a missing inventory and can become applicable', () => {
    const a = fresh()
    const outcome = state => find(updateEvidence(a, 'exports', state), 'ARCH-EXPORT').status
    assert.equal(outcome('verified'), 'not-applicable')
    assert.equal(outcome('missing'), 'missing')
    assert.equal(outcome('enabled'), 'pass')
    assert.equal(outcome('noncompliant'), 'fail')
})

test('offline findings cite exact fixture bytes and survive moves and duplicate delivery', () => {
    for (const snapshot of Object.values(catalogScans.snapshots)) {
        const bytes = readFileSync(new URL('..' + snapshot.url, import.meta.url))
        assert.equal(createHash('sha256').update(bytes).digest('hex'), snapshot.sha256)
        const lines = bytes.toString().split('\n')
        for (const f of snapshot.findings) assert.equal(lines[f.line - 1].trim(), 'log.info(tile.' + f.field + ')')
    }
    const a = fresh()
    const scan = a.scan
    assert.deepEqual([scan.rawCount, scan.uniqueCount, scan.duplicates], [3, 2, 1])
    assert.deepEqual(scan.items.map(r => [r.id, r.beforeLine, r.afterLine, r.change]), [
        ['preview.review_note', 5, 6, 'persistent'],
        ['publish.observer_alias', 9, null, 'not-reported'],
        ['index.observer_alias', null, 14, 'new']
    ])
    assert.equal(find(a, 'ARCH-LOG').status, 'review')
    const flagged = reviewFinding(a, 'ARCH-LOG', 'confirm')
    assert.equal(find(flagged, 'ARCH-LOG').status, 'fail')
    assert.equal(find(reviewFinding(flagged, 'ARCH-LOG', 'reopen'), 'ARCH-LOG').status, 'review')
    const fixed = updateEvidence(flagged, 'scan', 'repaired')
    assert.equal(fixed.scan.uniqueCount, 0)
    assert.equal(find(fixed, 'ARCH-LOG').status, 'pass')
    assert.equal(find(fixed, 'ARCH-LOG').action, null)
    assert.equal(updateEvidence(fixed, 'scan', 'missing').scan, null)
})

test('the two-check handoff and full scenario both respect the three allowed evidence presets', () => {
    for (const scenario of ['archive', 'brief']) for (const evidence of ['valid', 'missing', 'stale']) {
        const a = createAssessment({evidence}, scenario)
        assert.equal(a.counts.total, scenario === 'archive' ? 5 : 2)
        assert.equal(find(a, 'DTBC-0002').status, evidence === 'valid' ? 'pass' : evidence)
        assert.equal(find(a, 'DTBC-0011').status, 'pass')
        assert.deepEqual(validateAssessment(structuredClone(a)), a)
        const packet = tracePacket(...assessmentTrace(a))
        assert.equal(packet.events.length, a.counts.total + 3)
    }
    assert.notEqual(fresh().runId, fresh().runId)
})

test('unsupported controls, invented reviewer actions and stale or altered artifacts fail closed', () => {
    const a = fresh()
    const changed = updateEvidence(a, 'location', 'missing')
    const divergent = updateEvidence(a, 'location', 'pending')
    for (const args of [null, {}, {evidence: 'current'}, {evidence: 'valid', url: 'outside'}]) {
        assert.throws(() => createAssessment(args))
    }
    assert.throws(() => createAssessment({evidence: 'valid'}, 'production'))
    assert.throws(() => reviewFinding(a, 'ARCH-LOG', 'pass'))
    assert.throws(() => updateEvidence(a, 'location', '2'))
    assert.throws(() => updateEvidence(a, 'unknown', 'verified'))
    assert.throws(() => importAssessment(exportAssessment(a), changed))
    assert.throws(() => importAssessment(exportAssessment(divergent), changed))
    assert.deepEqual(importAssessment(exportAssessment(changed), a), changed)
    for (const invalid of ['', '{', 'a'.repeat(artifactLimit + 1), 'é'.repeat(artifactLimit / 2 + 1),
        '{"schema":"a","schema":"b"}', '[]', 'null', '[1e999]']) {
        assert.throws(() => importAssessment(invalid))
    }
    for (const alter of [
        v => { v.schema = 'archive-assessment/0' },
        v => { v.counts.pass++ },
        v => { v.rules[0].sourceUrl = 'outside' },
        v => { v.findings[0].status = 'pass' },
        v => { v.scan.items[0].field = 'different' },
        v => { v.records[0].version++ },
        v => { v.records[0].extra = 'injected' },
        v => { v.log[0].value = 'verified' },
        v => { v.provenance.version = 'old' },
        v => { delete v.provenance.execution },
        v => { v.provenance.execution = 'changed' },
        v => { v.evidenceRevision = 99 }
    ]) {
        const tampered = structuredClone(changed)
        alter(tampered)
        assert.throws(() => importAssessment(JSON.stringify(tampered)))
    }
})

test('bounded history can be replayed in a new session, including a bare JSON export', () => {
    let a = fresh()
    for (let i = 0; i < 96; i++) a = updateEvidence(a, 'location', i % 2 ? 'verified' : 'pending')
    assert.throws(() => updateEvidence(a, 'location', 'stale'))
    assert.deepEqual(importAssessment(exportAssessment(a)), a)
    assert.deepEqual(importAssessment(JSON.stringify(a, null, 2)), a)
})

class NodeWorker {
    constructor(url, options) {
        assert.equal(url.pathname.split('/').at(-1), 'verification-worker.js')
        assert.equal(options.type, 'module')
        this.thread = new Worker(new URL('./verification/node-worker.mjs', import.meta.url))
        this.thread.on('message', data => this.onmessage?.({data}))
        this.thread.on('error', error => this.onerror?.(error))
    }
    postMessage(message) { this.thread.postMessage(message) }
    terminate() { return this.thread.terminate() }
}

test('two real worker threads reproduce every independent check on the same edited inputs', async () => {
    let a = updateEvidence(fresh(), 'location', 'conflict')
    a = reviewFinding(a, 'ARCH-LOG', 'confirm')
    a = reviewFinding(a, 'DTBC-0011', 'request')
    const result = await benchmarkAssessment(a, {WorkerClass: NodeWorker})
    assert.equal(result.equivalent, true)
    assert.equal(result.workers, 2)
    assert.equal(result.checks, 5)
    assert.equal(result.runs, 9)
    assert.equal(result.batch, 32)
    for (const group of [result.sequential, result.parallel]) {
        assert.equal(group.values.length, result.runs)
        const sorted = group.values.toSorted((a, b) => a - b)
        assert.equal(group.min, sorted[0])
        assert.equal(group.median, sorted[4])
        assert.equal(group.max, sorted[8])
        assert.ok(group.values.every(v => Number.isFinite(v) && v >= 0))
    }
})

test('missing workers, cancellation or non-equivalent results cannot generate a speed claim', async () => {
    const a = fresh()
    await assert.rejects(benchmarkAssessment(a, {WorkerClass: null}))
    const controller = new AbortController()
    const pending = benchmarkAssessment(a, {WorkerClass: NodeWorker, signal: controller.signal})
    controller.abort()
    await assert.rejects(pending, {name: 'AbortError'})
    await assert.rejects(benchmarkAssessment(a, {WorkerClass: NodeWorker, signal: controller.signal}),
        {name: 'AbortError'})
    class Incorrect {
        postMessage(value) {
            const data = value === 'ready' ? value : Array.from({length: value.batch}, () => [])
            queueMicrotask(() => this.onmessage?.({data}))
        }
        terminate() {}
    }
    await assert.rejects(benchmarkAssessment(a, {WorkerClass: Incorrect}), /different results/)
})

test('Trusted Types allows only the literal module worker URL and reuses one policy', async () => {
    const created = []
    const originalLocation = globalThis.location
    const originalTypes = globalThis.trustedTypes
    try {
        globalThis.trustedTypes = {
            createPolicy(name, methods) {
                assert.equal(name, 'verification-worker')
                created.push(methods)
                return {createScriptURL: candidate => new URL(methods.createScriptURL(candidate))}
            }
        }
        globalThis.location = {origin: 'https://outside.invalid'}
        const {benchmarkAssessment: run} = await import('../js/verification-benchmark.js?policy-test')
        await assert.rejects(run(fresh(), {WorkerClass: NodeWorker}))
        assert.equal(created.length, 0)
        globalThis.location = {origin: new URL(import.meta.url).origin}
        await run(fresh(), {WorkerClass: NodeWorker})
        await run(fresh(), {WorkerClass: NodeWorker})
        assert.equal(created.length, 1)
        const url = new URL('../js/verification-worker.js', import.meta.url).href
        for (const bad of [undefined, null, 'verification-worker.js', url + '?v=2', url + '#extra',
            url.replace('verification-worker.js', 'verification-engine.js'), 'https://outside.invalid/a.js']) {
            assert.throws(() => created[0].createScriptURL(bad))
        }
        assert.equal(created[0].createScriptURL(url), url)
    } finally {
        if (originalLocation === undefined) delete globalThis.location
        else globalThis.location = originalLocation
        if (originalTypes === undefined) delete globalThis.trustedTypes
        else globalThis.trustedTypes = originalTypes
    }
})
