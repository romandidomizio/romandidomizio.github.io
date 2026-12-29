import { validateAssessment } from './verification-engine.js'
import { runBatch } from './verification-batch.js'
import { same } from './verification-format.js'

const runs = 9
const warmup = 2
const batch = 32
const interrupted = () => new DOMException('The comparison was canceled.', 'AbortError')
const unavailable = () => new Error('The worker comparison is unavailable. Local checks still work.')

const workerURL = new URL('./verification-worker.js', import.meta.url).href
let workerPolicy

function workerSource() {
    if (!globalThis.trustedTypes) return new URL(workerURL)
    if (new URL(workerURL).origin !== globalThis.location?.origin) throw unavailable()
    workerPolicy ??= globalThis.trustedTypes.createPolicy('verification-worker', {
        createScriptURL(candidate) {
            if (candidate !== workerURL) throw new TypeError('Unexpected verification worker.')
            return workerURL
        }
    })
    return workerPolicy.createScriptURL(workerURL)
}

function send(worker, input, signal) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => finish(reject, unavailable()), 10000)
        function finish(done, value) {
            clearTimeout(timer)
            signal.removeEventListener('abort', abort)
            worker.onmessage = worker.onerror = worker.onmessageerror = null
            done(value)
        }
        const abort = () => finish(reject, interrupted())
        if (signal.aborted) return abort()
        signal.addEventListener('abort', abort, {once: true})
        worker.onmessage = e => finish(resolve, e.data)
        worker.onerror = worker.onmessageerror = () => finish(reject, unavailable())
        try {
            worker.postMessage(input)
        } catch {
            finish(reject, unavailable())
        }
    })
}

function distribution(values) {
    const sorted = [...values].sort((a, b) => a - b)
    return {values, min: sorted[0], median: sorted[Math.floor(sorted.length / 2)], max: sorted.at(-1)}
}

export async function benchmarkAssessment(value, {signal, WorkerClass = globalThis.Worker} = {}) {
    const a = validateAssessment(value)
    if (signal?.aborted) throw interrupted()
    if (typeof WorkerClass !== 'function') throw unavailable()
    const items = a.findings.map(f => ({
        id: f.id, action: f.action, state: a.records.find(r => r.id === f.refs[0]).state
    }))
    const expected = a.findings.map(({checkedAt, previousStatus, ...finding}) => finding)
    const all = {scenario: a.scenario, items, batch}
    const split = Math.ceil(items.length / 2)
    const jobs = [{...all, items: items.slice(0, split)}, {...all, items: items.slice(split)}]
    const workers = []
    const controller = new AbortController()
    const cancel = () => controller.abort()
    const samples = {sequential: [], parallel: []}
    signal?.addEventListener('abort', cancel, {once: true})
    try {
        const start = performance.now()
        const source = workerSource()
        for (let i = 0; i < 2; i++) workers.push(new WorkerClass(source, {type: 'module'}))
        const ready = await Promise.all(workers.map(w => send(w, 'ready', controller.signal)))
        if (ready.some(reply => reply !== 'ready')) throw unavailable()
        const setupMs = performance.now() - start
        for (let n = 0; n < runs + warmup; n++) {
            // Alternate order. Each parallel batch includes both message
            // transfers and reassembly. Compare every output outside the timer.
            const order = n % 2 ? ['parallel', 'sequential'] : ['sequential', 'parallel']
            for (const kind of order) {
                if (controller.signal.aborted) throw interrupted()
                const begin = performance.now()
                let results
                if (kind === 'sequential') {
                    results = runBatch(all)
                } else {
                    const [left, right] = await Promise.all(workers.map((w, i) =>
                        send(w, jobs[i], controller.signal)))
                    if (!Array.isArray(left) || !Array.isArray(right) ||
                        left.length !== batch || right.length !== batch) throw unavailable()
                    results = left.map((row, i) => row.concat(right[i]))
                }
                const duration = performance.now() - begin
                if (!results.every(output => same(output, expected))) {
                    throw new Error('The checks produced different results. No timing comparison is available.')
                }
                if (n >= warmup) samples[kind].push(duration)
            }
        }
        return {
            runId: a.runId, revision: a.revision, workers: workers.length, warmup, runs, batch, setupMs,
            checks: items.length, equivalent: true,
            sequential: distribution(samples.sequential), parallel: distribution(samples.parallel)
        }
    } finally {
        cancel()
        signal?.removeEventListener('abort', cancel)
        for (const worker of workers) worker.terminate()
    }
}
