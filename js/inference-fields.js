// Bounded, JSON-compatible settings shared by the two capacity demos.
export function numberField(label, min, max, help, step = 1) {
    return Object.freeze({ type: 'number', label, min, max, step, help });
}
export function choiceField(label, options, help) {
    return Object.freeze({ type: 'select', label, options: Object.freeze(options), help });
}
export function toggleField(label, help) {
    return Object.freeze({ type: 'checkbox', label, help });
}
export const seedField = numberField('Seed', 0, 999999, 'Use the same seed to repeat the scenario.');

export function record(value) {
    return value !== null && typeof value === 'object' &&
        (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

export function settings(fields, defaults, overrides) {
    if (!record(overrides)) throw new TypeError('Expected a settings object.');
    for (const key of Reflect.ownKeys(overrides)) {
        if (!Object.hasOwn(fields, key) || !Object.prototype.propertyIsEnumerable.call(overrides, key)) {
            throw new TypeError('Unknown setting.');
        }
    }
    const result = {};
    for (const [key, field] of Object.entries(fields)) {
        const value = Object.hasOwn(overrides, key) ? overrides[key] : defaults[key];
        let valid;
        if (field.type === 'number') {
            valid = Number.isFinite(value) && value >= field.min && value <= field.max &&
                (field.step === 1 ? Number.isSafeInteger(value) : Number(value.toFixed(2)) === value);
        } else if (field.type === 'checkbox') valid = typeof value === 'boolean';
        else valid = field.options.includes(value);
        if (!valid) throw new RangeError('Check the setting for ' + field.label + '.');
        // A typed -0 must agree with the zero saved in JSON and in the run ID.
        result[key] = Object.is(value, -0) ? 0 : value;
    }
    return result;
}

// Compact, reversible IDs for the inspector. Only validated settings enter them.
export function runKey(prefix, fields, config) {
    const parts = Object.entries(fields).map(([key, f]) => {
        const n = f.type === 'number' ? Math.round(config[key] / f.step) :
            f.type === 'checkbox' ? Number(config[key]) : f.options.indexOf(config[key]);
        return n.toString(36);
    });
    return [prefix, ...parts].join('.');
}
