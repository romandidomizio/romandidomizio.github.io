// This inspector shares the deployed P-10 model. Sandbox scores are
// independent of benchmark totals, annotations and human review decisions.
import { createWorkflow } from './telemetry-engine.js?v=dbaac4241435'
import { columns, describe, faults, gapOffsets, perturb, simulatedTrace } from './signal-features.js'

const sampleHash = '2a34698f41fd1a16324f26d86a9443f3c633e7554f524e53d4773b40ca83a52a'
const verified = new WeakSet()

// This is deliberately not a general NumPy reader. The pinned file alone
// has a 128-byte header and 6,100 rows of 55 little-endian float64 values.
export async function readP10(file) {
    const mismatch = 'Choose the pinned test/P-10.npy file from the coursework data.'
    if (!(file instanceof Blob) || file.size !== 2684128) throw new Error(mismatch)
    if (!globalThis.crypto?.subtle) {
        throw new Error('Open the lab over HTTPS or on localhost to verify the file.')
    }
    const bytes = await file.arrayBuffer()
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
    const hex = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
    if (hex !== sampleHash) throw new Error(mismatch)
    const input = new DataView(bytes)
    const values = Array.from({length: 6100}, (_, i) => input.getFloat64(128 + i * 55 * 8, true))
    verified.add(Object.freeze(values))
    return values
}

const unit = value => Number.isFinite(value) && value >= 0 && value <= 1
const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max
const vector = (values, size = columns.length) => Array.isArray(values) && values.length === size &&
    Array.from(values).every(Number.isFinite)
const means = values => vector(values, 10) && values.every(v => Math.abs(v) <= 1)
const ranking = row => unit(row?.averagePrecision) && unit(row?.rocAuc)

function validCounts(row, split) {
    if (!ranking(row) || !['tp', 'tn', 'fp', 'fn'].every(key => integer(row[key], 0, 1211))) return false
    const {tp, tn, fp, fn} = row
    return tp + tn + fp + fn === split?.windows && tp + fn === split.positives &&
        row.precision === tp / (tp + fp) && row.recall === tp / (tp + fn) &&
        row.f1 === 2 * tp / (2 * tp + fp + fn)
}

function validOverlap(result, model) {
    if (!integer(result?.distinctTest, 1, 6100) || !integer(result.coveredByTrain, 0, result.distinctTest) ||
        !Array.isArray(result.histogram) || !result.histogram.length || result.histogram.length > 10) return false
    let total = 0
    let previous = -1
    for (const row of result.histogram) {
        if (!vector(row, 2) || !integer(row[0], previous + 1, model.window) ||
            !integer(row[1], 1, model.windows.length)) return false
        previous = row[0]
        total += row[1]
    }
    return total === model.windows.length && result.minSingle === result.histogram[0][0]
}

function checkMetadata(model, meta, windows) {
    const fail = () => { throw new Error('Invalid P-10 study data. Reload the lab to try again.') }
    if (meta?.schema !== 'p10-signal-v1' || meta.source !== sampleHash ||
        meta.revision !== model.revision || meta.selected?.cutoff !== model.defaultVotes / model.trees.length ||
        !Array.isArray(meta.validation) || meta.validation.length !== 5 ||
        !meta.validation.every(row => ranking(row) && typeof row.name === 'string') ||
        meta.selected.name !== meta.validation[0].name ||
        !validCounts(meta.selected.test, meta.split?.test) ||
        !validCounts(meta.selected.validation, meta.split?.validation) || !validOverlap(meta.overlap, model) ||
        !vector(meta.center) || !vector(meta.scale) || !meta.scale.every(v => v > 0) ||
        !vector(meta.bounds, 2) || meta.bounds[0] >= meta.bounds[1] ||
        !vector(meta.importance) || !meta.importance.every(unit) ||
        Math.abs(meta.importance.reduce((sum, v) => sum + v, 0) - 1) > 1e-10 ||
        !integer(meta.seed, 0, 999999) || !integer(meta.presetLevel, 1, 10) ||
        !Array.isArray(meta.presets) || !meta.presets.length || meta.presets.length > windows.size) fail()
    const seen = new Set()
    for (const {start, variants} of meta.presets) {
        if (!windows.has(start) || seen.has(start)) fail()
        seen.add(start)
        for (const kind of faults) {
            const variant = variants?.[kind]
            if (!vector(variant?.x) || !means(variant.means) || !integer(variant.changed, 0, 50)) fail()
        }
    }
}

function inputCheck(start, cutoff, number, windows) {
    if (!windows.has(start)) throw new RangeError('Select an original P-10 test window.')
    if (!integer(cutoff, 1, 200)) throw new RangeError('Choose a cutoff from 1 to 200 votes.')
    if (!integer(number, 1, 200)) throw new RangeError('Choose a tree from 1 to 200.')
}

// This describes overlap in the training split. It is independent of
// nearest-neighbor retrieval, which excludes these overlapping examples.
function closestTrainingWindow(model, start) {
    let trainStart
    let gap = Infinity
    for (const [candidate] of model.reference) {
        const distance = Math.abs(candidate - start)
        if (distance < gap || (distance === gap && candidate < trainStart)) {
            trainStart = candidate
            gap = distance
        }
    }
    return {trainStart, count: Math.max(0, model.window - gap)}
}

function treeVote(node, x, steps) {
    while (Array.isArray(node)) {
        const index = node[0]
        const split = node[1]
        const left = x[index] <= split
        if (steps) steps.push({index, name: columns[index][1], z: x[index], split, left})
        node = node[left ? 2 : 3]
    }
    return node
}

function explain(model, meta, start, cutoff, z, number = 1) {
    // scikit-learn uses float32 at the tree boundary, double for logistic regression.
    const x = Float32Array.from(z)
    if (!x.every(Number.isFinite)) throw new RangeError('Invalid standardized inputs. No score.')
    const steps = []
    const treeVotes = model.trees.map((tree, i) => treeVote(tree, x, i === number - 1 ? steps : null))
    const votes = treeVotes.reduce((sum, vote) => sum + vote, 0)
    const tree = {number, vote: treeVotes[number - 1], steps}
    const features = columns.map(([key, name], index) => {
        // One measured perturbation at a time. Setting z to zero means
        // replacing this input with its training mean, holding others fixed.
        const altered = x.slice()
        altered[index] = 0
        const votesAtMean = model.trees.reduce((sum, t) => sum + treeVote(t, altered), 0)
        const weight = model.reviewer.weights[index]
        const recovered = z[index] * meta.scale[index] + meta.center[index]
        // The study vectors are rounded to 12 decimal places. Restore
        // integer counts for display without changing the model input.
        const value = key === 'outlier_count' ? Math.round(recovered) || 0 : recovered
        const contribution = weight * z[index]
        if (!Number.isFinite(value) || !Number.isFinite(contribution)) {
            throw new RangeError('Invalid model inputs. No score.')
        }
        return {
            index, key, name, value, z: z[index], weight, contribution,
            importance: meta.importance[index], votesAtMean, deltaVotes: votesAtMean - votes
        }
    })
    const intercept = model.reviewer.bias
    const logOdds = features.reduce((sum, item) => sum + item.contribution, intercept)
    if (!Number.isFinite(logOdds)) throw new RangeError('Invalid logistic inputs. No score.')
    const score = 1 / (1 + Math.exp(-logOdds))
    const detector = votes >= cutoff ? 'alert' : 'clear'
    const reviewer = score >= 0.5 ? 'alert' : 'clear'
    return {
        start, cutoff, votes, score, detector, reviewer, route: detector === reviewer ? detector : 'review',
        intercept, logOdds, features, tree, treeVotes, overlap: closestTrainingWindow(model, start)
    }
}

function compare(source, options, before, after, missing, changed) {
    const {start, cutoff} = before
    const {kind, level, seed} = options
    const difference = i => after.features[i].value - before.features[i].value
    return {
        source, start, cutoff, kind, level, seed, bin: source === 'preset' ? 5 : 1, before, after, changed,
        missing: missing.map(i => start + i),
        delta: {
            votes: after.votes - before.votes, score: after.score - before.score,
            logOdds: after.logOdds - before.logOdds,
            mean: difference(0), std: difference(1), range: difference(5)
        }
    }
}

export function createSignalLab(model, meta, samples = null) {
    if (samples !== null && !verified.has(samples)) {
        throw new Error('Verify the local P-10 file before using its readings.')
    }
    // Reuse the deployed model validator and compare each explanation to
    // the study workflow. This module does not write to its decisions.
    const study = createWorkflow(model)(model.defaultVotes)
    const windows = new Map(model.windows.map(([start, x], i) => [start, {x, row: study[i]}]))
    checkMetadata(model, meta, windows)
    const presets = new Map(meta.presets.map(({start, variants}) => [start, variants]))

    function inspect(start, cutoff, treeNumber = 1) {
        inputCheck(start, cutoff, treeNumber, windows)
        const {x, row} = windows.get(start)
        const info = explain(model, meta, start, cutoff, x, treeNumber)
        if (info.votes !== row.detector.votes || info.score !== row.reviewer.score) {
            throw new Error('The explanation does not match the study model.')
        }
        return info
    }

    function bins(start) {
        const offset = start / model.bin
        const slice = model.means.slice(offset, offset + model.window / model.bin)
        if (!means(slice)) throw new RangeError('Invalid P-10 averages.')
        return slice
    }

    function trace(start) {
        if (!windows.has(start)) throw new RangeError('Select an original P-10 test window.')
        return samples ? samples.slice(start, start + model.window) : simulatedTrace(bins(start), start)
    }

    function simulate(start, cutoff, options) {
        inputCheck(start, cutoff, 1, windows)
        const original = trace(start)
        const edit = perturb(original, options)
        function run(values, filled) {
            const raw = describe(filled, meta.bounds)
            const z = raw.map((value, i) => (value - meta.center[i]) / meta.scale[i])
            return {...explain(model, meta, start, cutoff, z), values, filled}
        }
        const before = run(original, original.slice())
        if (samples) {
            const {x, row} = windows.get(start)
            if (before.features.some((item, i) => Math.abs(item.z - x[i]) > 1e-8) ||
                before.votes !== row.detector.votes || Math.abs(before.score - row.reviewer.score) > 1e-8) {
                throw new Error('Local readings do not reproduce the selected window. No score.')
            }
        }
        const after = run(edit.values, edit.filled)
        return compare(samples ? 'import' : 'simulation', options, before, after, edit.missing, edit.changed)
    }

    function preset(start, cutoff, kind) {
        inputCheck(start, cutoff, 1, windows)
        if (!presets.has(start) || !faults.includes(kind)) {
            throw new RangeError('Choose an available recorded window and fault.')
        }
        const options = {kind, level: meta.presetLevel, seed: meta.seed}
        const recorded = presets.get(start)[kind]
        const missing = kind === 'missing' ? gapOffsets(options.level, options.seed) : []
        const before = {...inspect(start, cutoff), values: bins(start), filled: bins(start)}
        const after = {
            ...explain(model, meta, start, cutoff, recorded.x),
            values: recorded.means.slice(), filled: recorded.means.slice()
        }
        return compare('preset', options, before, after, missing, recorded.changed)
    }

    const lab = {inspect, trace, simulate, preset, presetStarts: Object.freeze([...presets.keys()])}
    // Keep local readings out of accidental serialization of the lab itself.
    Object.defineProperty(lab, 'samples', {value: samples})
    return Object.freeze(lab)
}
