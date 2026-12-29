import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createWorkflow } from '../js/telemetry-engine.js'
import { evaluate, overlap } from '../js/telemetry-evaluation.js'
import { columns, describe, faults, fillGaps, perturb } from '../js/signal-features.js'
import { createSignalLab, readP10 } from '../js/signal-lab.js'

const load = name => JSON.parse(readFileSync(new URL('../data/' + name, import.meta.url)))
const model = load('curiosity.json')
const meta = load('signal.json')
const run = createWorkflow(model)
const rows = run(model.defaultVotes)
const lab = createSignalLab(model, meta)
const options = {kind: 'spike', level: 6, seed: 42}
const ramp = Array.from({length: 50}, (_, i) => 2 * i / 49 - 1)
const close = (actual, expected, tolerance = 1e-10) =>
    assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} differs from ${expected}`)

test('selection uses all five validation rankings, then scores only the winning model on test', () => {
    assert.deepEqual(meta.split, {
        train: {windows: 726, positives: 22}, validation: {windows: 242, positives: 7},
        test: {windows: 243, positives: 7}
    })
    // Notebook cell 16 reports six decimal places for both ranking metrics.
    assert.deepEqual(meta.validation.map(row => [
        row.name, row.averagePrecision.toFixed(6), row.rocAuc.toFixed(6)
    ]), [
        ['Random Forest', '1.000000', '1.000000'],
        ['RBF SVM', '0.898810', '0.989666'],
        ['Gradient Boosting', '0.861275', '0.858967'],
        ['Logistic Regression', '0.730490', '0.817629'],
        ['Dummy (Stratified)', '0.028926', '0.489362']
    ])
    assert.equal(meta.selected.name, meta.validation[0].name)
    assert.equal(meta.selected.cutoff, 31 / 200)
    const {validation, test: result} = meta.selected
    assert.equal(validation.precision, 1)
    assert.equal(validation.recall, 1)
    assert.deepEqual([result.tp, result.fp, result.tn, result.fn], [7, 1, 235, 0])
    close(result.precision, 7 / 8)
    close(result.recall, 7 / 7)
    close(result.f1, 14 / 15)

    // Compute average precision from tied groups independently of the exporter.
    let previousRecall = 0
    let area = 0
    for (let v = 200; v >= 0; v--) {
        const flags = rows.filter(r => r.detector.votes >= v)
        if (!flags.length) continue
        const hits = flags.filter(r => overlap(r.start) > 0).length
        const recall = hits / (result.tp + result.fn)
        area += (recall - previousRecall) * hits / flags.length
        previousRecall = recall
    }
    close(area, result.averagePrecision)
    assert.ok(area > result.precision)
})

test('raw index union coverage is distinct from overlap with a single training window', () => {
    const keys = starts => new Set(starts.flatMap(i => Array.from({length: 50}, (_, j) => i + j)))
    const train = model.reference.map(([i]) => i)
    const trainKeys = keys(train)
    const testKeys = keys(rows.map(r => r.start))
    const histogram = new Map()
    for (const {start} of rows) {
        const candidates = train.map(i => ({
            trainStart: i, count: Math.max(0, Math.min(i + 50, start + 50) - Math.max(i, start))
        }))
        const best = candidates.sort((a, b) => b.count - a.count || a.trainStart - b.trainStart)[0]
        assert.deepEqual(lab.inspect(start, 31).overlap, best)
        histogram.set(best.count, (histogram.get(best.count) ?? 0) + 1)
    }
    const audit = {
        distinctTest: testKeys.size, coveredByTrain: [...testKeys].filter(i => trainKeys.has(i)).length,
        minSingle: Math.min(...histogram.keys()), histogram: [...histogram].sort(([a], [b]) => a - b)
    }
    assert.deepEqual(audit, meta.overlap)
    assert.deepEqual(audit, {distinctTest: 5425, coveredByTrain: 5425, minSingle: 35,
        histogram: [[35, 10], [40, 36], [45, 197]]})
})

test('twelve returned neighbors include repeats and distant, misleading normal labels', () => {
    // Independently measured with scipy.spatial.distance.cdist on the website vectors.
    const queries = [
        [3550, 34, [4310, 1155, 925], [0.088731, 0.135290, 0.142473]],
        [4625, 123, [4760, 5310, 5945], [11.116000, 11.856402, 12.610140]],
        [4630, 122, [4760, 5325, 5945], [10.975235, 11.392455, 12.417935]],
        [4635, 116, [4770, 5580, 5670], [12.510950, 12.818332, 12.840878]]
    ]
    const queue = rows.filter(row => row.route === 'review')
    assert.deepEqual(queue.map(r => r.start), queries.map(([i]) => i))
    const unique = new Set()
    for (const [start, votes, starts, distances] of queries) {
        const row = queue.find(r => r.start === start)
        const examples = row.reviewer.examples
        assert.equal(row.detector.votes, votes)
        assert.deepEqual(examples.map(r => r.start), starts)
        const [, query] = model.windows.find(([i]) => i === start)
        const barred = [start]
        for (const [i, item] of examples.entries()) {
            close(item.distance, distances[i], 5e-7)
            assert.equal(item.label, 0)
            const eligible = model.reference.filter(([j]) => barred.every(k => Math.abs(k - j) >= 50))
            const candidates = eligible.map(([, , x]) => Math.hypot(...x.map((v, j) => query[j] - v)))
            close(item.distance, Math.min(...candidates))
            unique.add(item.start)
            barred.push(item.start)
        }
    }
    assert.equal(unique.size, 10)
    assert.equal(overlap(4635), 50)
})

test('one vote at 4,635 converts a pending positive to a shared miss, including the old 130 link', () => {
    for (const [cutoff, route, soloHits, misses, pending] of [
        [116, 'review', 5, 0, 5], [117, 'clear', 4, 1, 4], [130, 'clear', 2, 3, 2]
    ]) {
        const info = lab.inspect(4635, cutoff)
        assert.equal(info.votes, 116)
        assert.equal(info.route, route)
        assert.equal(info.reviewer, 'clear')
        const {solo, pair, human} = evaluate(run(cutoff), new Map([[4635, 'alert']]))
        assert.equal(solo.hits, soloHits)
        assert.deepEqual(pair, {hits: 2, falseAlerts: 0, misses, pending, pendingPositive: pending})
        assert.equal(human.hits, 2 + Number(route === 'review'))
    }
})

test('explanations reconcile all 243 decisions, intercept and float32 branches', () => {
    assert.equal(columns.length, 23)
    close(meta.importance.reduce((sum, v) => sum + v, 0), 1)
    for (const [i, row] of rows.entries()) {
        const treeIndex = i % 200
        const info = lab.inspect(row.start, 31, treeIndex + 1)
        assert.equal(info.route, row.route)
        assert.equal(info.votes, row.detector.votes)
        assert.equal(info.score, row.reviewer.score)
        assert.equal(info.features.length, columns.length)
        const sum = info.features.reduce((s, f) => s + f.contribution, 0)
        close(info.intercept + sum, info.logOdds)
        close(1 / (1 + Math.exp(-info.logOdds)), row.reviewer.score)
        assert.ok(Number.isInteger(info.features.at(-1).value))
        for (const f of info.features) {
            close(f.z * f.weight, f.contribution)
            close((f.value - meta.center[f.index]) / meta.scale[f.index], f.z)
            assert.equal(f.deltaVotes, f.votesAtMean - info.votes)
        }
        let node = model.trees[treeIndex]
        for (const step of info.tree.steps) {
            const [index, split, left, right] = node
            assert.equal(step.index, index)
            assert.equal(step.z, Math.fround(info.features[index].z))
            assert.equal(step.left, step.z <= split)
            node = step.left ? left : right
        }
        assert.equal(info.tree.vote, node)
        assert.equal(info.treeVotes[treeIndex], node)
    }
})

test('impurity importance, a single path and changes in forest votes answer different questions', () => {
    const {features, tree, votes, logOdds} = lab.inspect(4635, 116)
    assert.equal(tree.vote, 1)
    assert.equal(tree.steps.length, 1)
    assert.equal(tree.steps[0].index, 21)
    close(logOdds, -8.617393170453434)
    const ranked = features.toSorted((a, b) => b.importance - a.importance)
    assert.equal(ranked[0].key, 'diff_max')
    const range = features.find(f => f.key === 'range')
    assert.equal(range.votesAtMean, 85)
    assert.equal(range.deltaVotes, -31)
    assert.equal(votes, 116)
    const largestStep = lab.inspect(3550, 31).features.find(f => f.key === 'diff_max')
    assert.equal(largestStep.votesAtMean, 3)
    // Mean step is a scaled copy of last minus first, so varying only one
    // of these inputs can create an impossible combination.
    close(features[15].value * 49, features[13].value)
    close(features[15].z, features[13].z)
})

test('a linear ramp recovers known moments, quartiles, slope and changes', () => {
    const x = describe(ramp, [-0.5, 0.5])
    const n = ramp.length
    const expected = [
        0, Math.sqrt((n + 1) / (3 * (n - 1))), -1, 1, 0, 2, -0.5, 0.5, 1, 0,
        -6 * (n * n + 1) / (5 * (n * n - 1)), -1, 1, 2, 2 / 49, 2 / 49, 0, 2 / 49, 1
    ]
    expected.forEach((v, i) => close(x[i], v))
    assert.equal(x[22], 26)
    assert.equal(describe(ramp, [-1, 1])[22], 0)
})

test('DFT bands include DC, split at 8 and 16 and exclude the Nyquist bin', () => {
    for (const k of [1, 7, 8, 15, 16, 24, 25]) {
        const wave = ramp.map((_, i) => 0.4 + 0.4 * Math.cos(2 * Math.PI * i * k / 50))
        const bands = describe(wave, [-1, 1]).slice(19, 22)
        const expected = [400, 0, 0]
        if (k < 25) expected[k < 8 ? 0 : k < 16 ? 1 : 2] += 100
        bands.forEach((v, i) => close(v, expected[i]))
    }
})

test('constant windows and malformed readings cannot become silent clear decisions', () => {
    for (const values of [null, [], ramp.slice(1), [...ramp, 0], Array(50), Array(50).fill(0),
        Array(50).fill(0.99), ...[NaN, Infinity, -1.0001, '0', null].map(v => ramp.with(0, v))]) {
        assert.throws(() => describe(values, meta.bounds), RangeError)
    }
    assert.throws(() => describe(ramp, [1, 0]), RangeError)
    assert.throws(() => fillGaps(Array(50).fill(null)), RangeError)
    assert.throws(() => fillGaps(ramp.with(2, NaN)), RangeError)
    assert.equal(describe(Array(50).fill(0).with(0, 1), meta.bounds)[18], 0)
})

test('simulated input preserves all 2,430 selected bin means and shared positions', () => {
    const samples = new Map()
    assert.equal(lab.samples, null)
    for (const {start} of rows) {
        const trace = lab.trace(start)
        assert.equal(trace.length, 50)
        for (const [i, value] of trace.entries()) {
            assert.ok(Math.abs(value) <= 1)
            if (samples.has(start + i)) assert.equal(value, samples.get(start + i))
            samples.set(start + i, value)
        }
        for (let i = 0; i < 50; i += 5) {
            const average = trace.slice(i, i + 5).reduce((s, v) => s + v, 0) / 5
            close(average, model.means[(start + i) / 5], 1e-15)
        }
    }
})

test('spikes and gaps can reach both edges, with window-local repair and bounded changes', () => {
    const frozen = Object.freeze([...ramp])
    for (const [seed, position] of [[9, 0], [63, 49]]) {
        const spike = perturb(frozen, {kind: 'spike', level: 10, seed})
        assert.equal(spike.changed, 1)
        assert.equal(spike.filled[position], 0)
        const gap = perturb(frozen, {kind: 'missing', level: 10, seed})
        const start = position === 0 ? 0 : 40
        assert.deepEqual(gap.missing, Array.from({length: 10}, (_, i) => start + i))
        assert.ok(gap.values.slice(start, start + 10).every(v => v === null))
        assert.ok(gap.filled.slice(start, start + 10).every(v => v === ramp[start ? 39 : 10]))
    }
    assert.deepEqual(frozen, ramp)
    assert.throws(() => fillGaps(ramp.map((v, i) => i < 11 ? null : v)), RangeError)
})

test('each seeded edit is reproducible, isolated from the original and resettable', () => {
    const snapshot = JSON.stringify(model)
    const study = lab.inspect(3550, 31)
    for (const kind of faults) {
        const settings = {...options, kind}
        const run1 = lab.simulate(3550, 31, settings)
        const other = lab.simulate(3550, 31, {...settings, seed: 999999})
        assert.equal(run1.source, 'simulation')
        assert.equal(run1.bin, 1)
        assert.deepEqual(run1, lab.simulate(3550, 31, settings))
        assert.deepEqual(other.before, run1.before)
        assert.notDeepEqual(other.after.values, run1.after.values)
        assert.ok(run1.changed > 0)
        assert.ok(run1.after.filled.every(v => Math.abs(v) <= 1))
        assert.equal(run1.delta.votes, run1.after.votes - run1.before.votes)
        const reset = lab.simulate(3550, 31, {...settings, level: 0, seed: 0})
        assert.deepEqual(reset.before, reset.after)
        assert.deepEqual(reset.before, run1.before)
        assert.equal(reset.changed, 0)
        assert.deepEqual(reset.missing, [])
        run1.before.values[1] = null
        run1.after.features[0].z = 0
        assert.deepEqual(lab.inspect(3550, 31), study)
    }
    assert.equal(JSON.stringify(model), snapshot)
    assert.deepEqual(run(31), rows)
})

test('recorded edits score derived inputs while the generated signal has its own baseline', () => {
    const direct = lab.preset(3550, 31, 'spike')
    const simulated = lab.simulate(3550, 31, options)
    assert.equal(direct.source, 'preset')
    assert.equal(direct.bin, 5)
    assert.deepEqual([direct.before.votes, direct.after.votes], [34, 103])
    assert.deepEqual([simulated.before.votes, simulated.after.votes], [10, 103])
    assert.equal(lab.preset(4715, 31, 'drift').after.route, 'review')
    assert.equal(lab.preset(4635, 31, 'missing').delta.votes, 0)
    for (const start of lab.presetStarts) for (const kind of faults) {
        const replay = lab.preset(start, 31, kind)
        assert.equal(replay.before.votes, lab.inspect(start, 31).votes)
        assert.equal(replay.after.values.length, 10)
        assert.equal(replay.missing.length, kind === 'missing' ? 6 : 0)
    }
})

test('invalid options, bounds, metadata and unverified local data fail closed', async () => {
    for (const bad of [null, {}, {...options, code: 'unused'}, {...options, kind: '__proto__'},
        ...[-1, 1000000, Infinity, 3.5, '42'].map(seed => ({...options, seed})),
        ...[-1, 11, NaN, 0.5, '0'].map(level => ({...options, level}))]) {
        assert.throws(() => lab.simulate(3550, 31, bad))
    }
    for (const bad of [0, 3551, 6050, -1, null, '3550']) assert.throws(() => lab.trace(bad))
    for (const bad of [0, 201, 0.5, null, '31']) {
        assert.throws(() => lab.inspect(3550, bad))
        assert.throws(() => lab.inspect(3550, 31, bad))
    }
    assert.throws(() => lab.preset(40, 31, 'spike'))
    assert.throws(() => lab.preset(3550, 31, 'invalid'))
    for (const bad of [{revision: 'old'}, {source: 'wrong'}, {scale: meta.scale.with(1, 0)},
        {validation: []}, {overlap: {}}, {importance: []}, {presets: []}, {bounds: [2, 1]}]) {
        assert.throws(() => createSignalLab(model, {...meta, ...bad}))
    }
    assert.throws(() => createSignalLab(model, meta, Array(6100).fill(0)))
    await assert.rejects(readP10(new Blob(['too small'])))
    await assert.rejects(readP10(new Blob([new Uint8Array(2684128)])))
})

// Separate local-source checks from the self-contained fixture run.
const {P10_FILE, SIGNAL_REFERENCE} = process.env
test('local P-10 import matches all 243 windows and all 32 recorded edits', {
    skip: !P10_FILE && 'Set P10_FILE to the pinned test/P-10.npy'
}, async t => {
    const samples = await readP10(new Blob([readFileSync(P10_FILE)]))
    const imported = createSignalLab(model, meta, samples)
    assert.ok(Object.isFrozen(imported.samples))
    assert.equal(imported.samples.length, 6100)
    assert.ok(!Object.keys(imported).includes('samples'))
    let maxDifference = 0
    for (const [start, x] of model.windows) {
        const result = imported.simulate(start, 31, {...options, level: 0})
        assert.equal(result.source, 'import')
        assert.deepEqual(result.before, result.after)
        const info = lab.inspect(start, 31)
        for (const f of result.before.features) {
            maxDifference = Math.max(maxDifference, Math.abs(f.z - x[f.index]))
        }
        assert.deepEqual(info.treeVotes, result.before.treeVotes)
        close(info.score, result.before.score)
    }
    t.diagnostic('Largest absolute standardized feature difference = ' + maxDifference)
    assert.ok(maxDifference < 1e-9)
    for (const start of lab.presetStarts) for (const kind of faults) {
        const replay = lab.preset(start, 31, kind)
        const local = imported.simulate(start, 31, {...options, kind})
        assert.deepEqual(replay.after.treeVotes, local.after.treeVotes)
        close(replay.after.score, local.after.score)
        assert.equal(replay.changed, local.changed)
        assert.deepEqual(replay.missing, local.missing)
        replay.after.features.forEach((f, i) => close(f.z, local.after.features[i].z, 1e-9))
        replay.after.values.forEach((v, i) => {
            const bin = local.after.filled.slice(i * 5, i * 5 + 5)
            close(v, bin.reduce((a, b) => a + b, 0) / 5, 5.01e-6)
        })
    }
})

test('48,600 tree votes and 5,589 one-feature substitutions agree with scikit-learn', {
    skip: !SIGNAL_REFERENCE && 'Set SIGNAL_REFERENCE using signal_study.py --reference'
}, () => {
    const ref = JSON.parse(readFileSync(SIGNAL_REFERENCE))
    assert.deepEqual(ref.starts, rows.map(row => row.start))
    for (const [i, start] of ref.starts.entries()) {
        const info = lab.inspect(start, 31)
        info.features.forEach((f, j) => close(f.z, ref.x[i][j], 1e-11))
        close(info.logOdds, ref.logOdds[i])
        assert.deepEqual(info.treeVotes, ref.trees[i])
        assert.deepEqual(info.features.map(f => f.votesAtMean), ref.votesAtMean[i])
    }
})
