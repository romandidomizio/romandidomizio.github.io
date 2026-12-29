// The only import format is this lab's own bounded, replayable JSON.
// Local checks guarantee consistency with the fictional fixtures, not authorship.
export const artifactLimit = 65536
export const maxEdits = 96

export function freeze(value) {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
        for (const child of Object.values(value)) freeze(child)
        Object.freeze(value)
    }
    return value
}

export function exactKeys(value, keys) {
    return value && Object.getPrototypeOf(value) === Object.prototype &&
        Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
}

export function same(left, right) {
    if (left === right) return true
    if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false
    if (Array.isArray(right)) {
        return Array.isArray(left) && left.length === right.length &&
            right.every((value, i) => Object.hasOwn(left, i) && same(left[i], value))
    }
    const keys = Object.keys(right)
    return exactKeys(left, keys) && keys.every(key => same(left[key], right[key]))
}

function checkSize(text) {
    if (typeof text !== 'string' || text.length > artifactLimit ||
        new TextEncoder().encode(text).length > artifactLimit) {
        throw new RangeError('Choose a Nightfall JSON export of at most 64 KiB.')
    }
}

export function encode(value) {
    const text = JSON.stringify(value)
    checkSize(text)
    return text
}

export function decode(text) {
    checkSize(text)
    try {
        const value = JSON.parse(text)
        // Ignore formatting whitespace, but reject duplicate keys and any
        // representation our own JSON encoder could not have produced.
        const compact = text.replace(/"(?:\\.|[^"\\])*"|\s+/g, token => token[0] === '"' ? token : '')
        if (JSON.stringify(value) === compact) return value
    } catch {
        // Malformed or pathologically nested input gets the same safe message.
    }
    throw new TypeError('Use the original JSON download. The file is malformed or has duplicate fields.')
}

export function limitReached() {
    throw new RangeError('This demo run reached its edit limit. Export it and start a new run.')
}

export function stale() {
    throw new Error('This result belongs to an earlier revision. Use the latest export or reset the demo.')
}
