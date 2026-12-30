// Match the column order in AegisNav notebook cell 12. All readings are
// normalized. A position is a sample index, with no assumed time unit.
export const columns = Object.freeze([
    ['mean', 'Mean reading'],
    ['std', 'Standard deviation'],
    ['min', 'Minimum'],
    ['max', 'Maximum'],
    ['median', 'Median'],
    ['range', 'Range'],
    ['q25', 'Lower quartile'],
    ['q75', 'Upper quartile'],
    ['iqr', 'Interquartile range'],
    ['skewness', 'Skewness'],
    ['kurtosis', 'Excess kurtosis'],
    ['first_value', 'First reading'],
    ['last_value', 'Last reading'],
    ['first_last_delta', 'Last minus first'],
    ['slope', 'Slope per sample'],
    ['diff_mean', 'Mean step'],
    ['diff_std', 'Step standard deviation'],
    ['diff_max', 'Largest absolute step'],
    ['lag1_autocorr', 'Lag-one correlation'],
    ['fft_band_0_energy', 'Spectral energy, bins 0 to 7'],
    ['fft_band_1_energy', 'Spectral energy, bins 8 to 15'],
    ['fft_band_2_energy', 'Spectral energy, bins 16 to 24'],
    ['outlier_count', 'Outlier count']
].map(Object.freeze))

export const faults = Object.freeze(['spike', 'drift', 'noise', 'missing'])
const length = 50
const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length
const center = values => {
    const average = mean(values)
    return values.map(value => value - average)
}
const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0)

function checkWindow(values, allowMissing = false) {
    if (!Array.isArray(values) || values.length !== length) {
        throw new RangeError('Select a window with exactly 50 readings.')
    }
    for (const value of values) {
        if (allowMissing && value === null) continue
        if (!Number.isFinite(value) || Math.abs(value) > 1) {
            throw new RangeError('Readings must be finite numbers from −1 to 1.')
        }
    }
}

// NumPy's default linear interpolation between ordered observations.
function percentile(sorted, fraction) {
    const rank = fraction * (sorted.length - 1)
    const lo = Math.floor(rank)
    return sorted[lo] + (rank - lo) * (sorted[Math.ceil(rank)] - sorted[lo])
}

// At 50 readings, a direct DFT needs only 1,250 products per component.
// Retain DC and omit Nyquist, just like fft(w)[:25] in the notebook.
const frequencies = Array.from({length: length / 2}, (_, k) => {
    const angles = Array.from({length}, (_, t) => 2 * Math.PI * k * t / length)
    return [angles.map(Math.cos), angles.map(Math.sin)]
})

function energies(values) {
    const bands = [0, 0, 0]
    frequencies.forEach(([cosine, sine], k) => {
        const power = dot(values, cosine) ** 2 + dot(values, sine) ** 2
        bands[k < 8 ? 0 : k < 16 ? 1 : 2] += power
    })
    return bands
}

const time = Array.from({length}, (_, i) => i - (length - 1) / 2)
export function describe(values, bounds) {
    checkWindow(values)
    if (!Array.isArray(bounds) || bounds.length !== 2 || !bounds.every(Number.isFinite) ||
        !(bounds[0] < bounds[1])) {
        throw new RangeError('The P-10 outlier bounds are unavailable.')
    }
    const ordered = [...values].sort((a, b) => a - b)
    const min = ordered[0]
    const max = ordered.at(-1)
    const q1 = percentile(ordered, 0.25)
    const q3 = percentile(ordered, 0.75)
    const deviations = center(values)
    const std = Math.sqrt(dot(deviations, deviations) / length)
    // The course model never saw a constant window. Skew and kurtosis
    // are undefined there, so avoid sending NaNs down arbitrary branches.
    if (min === max || std <= Math.abs(mean(values)) * Number.EPSILON) {
        throw new RangeError('Too little variation to measure skewness or kurtosis. No score.')
    }
    const skew = mean(deviations.map(d => (d / std) ** 3))
    const kurtosis = mean(deviations.map(d => (d / std) ** 4)) - 3
    const diff = values.slice(1).map((value, i) => value - values[i])
    const steps = center(diff)
    const a = center(values.slice(0, -1))
    const b = center(values.slice(1))
    const norm = Math.sqrt(dot(a, a) * dot(b, b))
    const lag = norm ? Math.max(-1, Math.min(1, dot(a, b) / norm)) : 0
    return [
        mean(values), std, min, max, percentile(ordered, 0.5), max - min, q1, q3, q3 - q1,
        skew, kurtosis, values[0], values.at(-1), values.at(-1) - values[0],
        dot(time, deviations) / dot(time, time), mean(diff),
        Math.sqrt(dot(steps, steps) / diff.length), Math.max(...diff.map(Math.abs)),
        lag, ...energies(values),
        values.filter(value => value < bounds[0] || value > bounds[1]).length
    ]
}

// A repeatable 32-bit linear congruential generator. The exporter uses
// the same three warm-up draws and integer arithmetic for recorded edits.
function generator(seed) {
    let state = seed
    function draw() {
        state = (Math.imul(1664525, state) + 1013904223) >>> 0
        return state / 4294967296
    }
    for (let i = 0; i < 3; i++) draw()
    return draw
}

// Synthetic within-bin variation sums to zero. Shared bins stay identical
// as the visitor moves across overlapping windows. Never use for study scores.
export function simulatedTrace(means, start) {
    if (!Array.isArray(means) || means.length !== length / 5 ||
        !Array.from(means).every(v => Number.isFinite(v) && Math.abs(v) <= 1) ||
        !Number.isInteger(start) || start < 0 || start > 6050 || start % 5) {
        throw new RangeError('Select ten five-reading means on the P-10 sample grid.')
    }
    return means.flatMap((value, i) => {
        const draw = generator(start + 5 * i)
        const limit = Math.min(0.0008, 1 - Math.abs(value))
        const a = (2 * draw() - 1) * limit
        const b = (2 * draw() - 1) * limit
        return [value + a, value + b, value, value - b, value - a]
    })
}

export function fillGaps(values) {
    checkWindow(values, true)
    if (values.filter(value => value === null).length > 10) {
        throw new RangeError('Too many missing readings. Remove at most ten per window.')
    }
    // Forward fill. Only a leading gap borrows a later reading. This is
    // an offline stress test confined to the selected window.
    let previous = values.find(value => value !== null)
    return values.map(value => {
        if (value !== null) previous = value
        return previous
    })
}

function checkSettings(level, seed) {
    if (!Number.isInteger(level) || level < 0 || level > 10 ||
        !Number.isInteger(seed) || seed < 0 || seed > 999999) {
        throw new RangeError('Use a whole level from 0 to 10 and a seed from 0 to 999999.')
    }
}

export function gapOffsets(level, seed) {
    checkSettings(level, seed)
    const start = Math.floor(generator(seed)() * (length - level + 1))
    return Array.from({length: level}, (_, i) => start + i)
}

export function perturb(original, options) {
    checkWindow(original)
    if (!options || Object.keys(options).length !== 3 || !faults.includes(options.kind) ||
        !['kind', 'level', 'seed'].every(key => Object.hasOwn(options, key))) {
        throw new TypeError('Choose a spike, drift, noise or missing readings.')
    }
    const {kind, level, seed} = options
    checkSettings(level, seed)
    const draw = generator(seed)
    const values = original.slice()
    const missing = kind === 'missing' ? gapOffsets(level, seed) : []
    const shifted = (value, amount) => Math.max(-1, Math.min(1, value + amount))
    if (level > 0 && kind === 'spike') {
        const i = Math.floor(draw() * length)
        values[i] = shifted(values[i], (values[i] > 0 ? -1 : 1) * level / 10)
    } else if (level > 0 && kind === 'drift') {
        const start = Math.floor(draw() * (length / 2))
        const target = (values.at(-1) > 0 ? -1 : 1) * level / 10
        for (let i = start; i < length; i++) {
            values[i] = shifted(values[i], target * (i - start) / (length - 1 - start))
        }
    } else if (level > 0 && kind === 'noise') {
        for (let i = 0; i < length; i++) {
            values[i] = shifted(values[i], (2 * draw() - 1) * level / 20)
        }
    } else {
        for (const i of missing) values[i] = null
    }
    const filled = fillGaps(values)
    const changed = filled.filter((value, i) => value !== original[i]).length
    return {values, filled, missing, changed}
}
