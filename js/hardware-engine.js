// One hypothetical decoder at full context. All weights stay resident in
// the selected memory. This estimates capacity, independent of execution speed.
const GiB = 2 ** 30;
const GB = 10 ** 9;

export const hardwareDefaults = Object.freeze({
    modelB: 70, weightBits: 4, overheadPct: 12.5,
    layers: 80, kvHeads: 8, headDim: 128, kvBits: 16,
    context: 8192, concurrency: 4,
    memory: 'vram', devices: 1, replicateKv: false,
    memoryGiB: 48, runtimeGiB: 2, diskGiB: 64
});

function number(label, min, max, help, step = 1) {
    return Object.freeze({ type: 'number', label, min, max, step, help });
}

function choice(label, options, help) {
    return Object.freeze({ type: 'select', label, options: Object.freeze(options), help });
}

export const hardwareFields = Object.freeze({
    modelB: number('Parameters (billions)', 0.1, 2048, 'Count all stored weights, including inactive experts.', 0.1),
    weightBits: choice('Bits per weight', [2, 4, 8, 16, 32], 'Assume the same precision across all weights.'),
    overheadPct: number('Extra weight storage (%)', 0, 100,
        'For scales and metadata. A 2-byte scale per 16 bytes of weights adds 12.5%. Adjust for your format.', 0.1),
    layers: number('Attention layers', 1, 256, 'Use the layer count from the model configuration.'),
    kvHeads: number('Key/value heads per layer', 1, 128, 'Count stored key/value heads. Query heads can share them.'),
    headDim: number('Values per head', 1, 256, 'Assume the same width for keys and values in every layer.'),
    kvBits: choice('Bits per cache value', [8, 16, 32], 'Cache precision can differ from weight precision.'),
    context: number('Tokens per conversation', 1, 262144, 'Include the prompt, history and space for the reply.'),
    concurrency: number('Concurrent conversations', 1, 32, 'Each gets a full, independent cache.'),
    memory: choice('Memory type', ['vram', 'unified', 'ram'],
        'Use VRAM for GPUs, unified for one shared pool or RAM for a CPU.'),
    devices: choice('Devices sharing one model', [1, 2, 4, 8],
        'Use 1 unless your runtime can split weights evenly across identical GPUs.'),
    replicateKv: Object.freeze({ type: 'checkbox', label: 'Keep a full cache on each GPU',
        help: 'Otherwise split key/value heads evenly across GPUs. One device always stores the whole cache.' }),
    memoryGiB: number('Available memory per device (GiB)', 0, 4096,
        'Subtract memory used by the OS and other apps first. Count shared memory once.', 0.25),
    runtimeGiB: number('Runtime reserve per device (GiB)', 0, 256,
        'Allow for buffers, cache metadata and temporary allocations on each device.', 0.25),
    diskGiB: number('Free disk space (GiB)', 0, 65536,
        'Budget for one stored copy. Leave extra room for downloads and conversions.', 0.25)
});

function configuration(overrides) {
    if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides) ||
        ![Object.prototype, null].includes(Object.getPrototypeOf(overrides))) {
        throw new TypeError('Expected a settings object.');
    }
    const config = { ...hardwareDefaults };
    for (const key of Reflect.ownKeys(overrides)) {
        const entry = Object.getOwnPropertyDescriptor(overrides, key);
        if (!Object.hasOwn(hardwareFields, key) || !entry?.enumerable || !Object.hasOwn(entry, 'value')) {
            throw new TypeError('Use only the listed hardware settings.');
        }
        const field = hardwareFields[key];
        const value = entry.value;
        if (field.type === 'number') {
            // Compare the original value to the grid. Multiplication alone
            // can round a neighboring floating-point value to a whole step.
            const scale = 1 / field.step;
            if (!Number.isFinite(value) || value < field.min || value > field.max ||
                value !== Math.round(value * scale) / scale) {
                throw new RangeError(`Check ${field.label}. Use ${field.min} to ${field.max} in steps of ${field.step}.`);
            }
        } else if (field.type === 'checkbox' ? typeof value !== 'boolean' : !field.options.includes(value)) {
            throw new RangeError('Check the setting for ' + field.label + '.');
        }
        config[key] = value === 0 ? 0 : value;
    }
    if (config.memory !== 'vram' && config.devices !== 1) {
        throw new RangeError('Select one device for RAM or unified memory. Only VRAM supports a split here.');
    }
    if (!config.replicateKv && config.kvHeads % config.devices !== 0) {
        throw new RangeError('Choose a device count that divides the key/value heads evenly or keep a full cache on each GPU.');
    }
    return config;
}

function budget(requiredGiB, availableGiB) {
    return { requiredGiB, availableGiB, headroomGiB: availableGiB - requiredGiB, fits: requiredGiB <= availableGiB };
}

function memoryBudget(weightsGiB, kvGiB, runtimeGiB, availableGiB) {
    return { weightsGiB, kvGiB, runtimeGiB, ...budget(weightsGiB + kvGiB + runtimeGiB, availableGiB) };
}

export function estimateHardware(overrides = {}) {
    const config = configuration(overrides);
    const { devices, memoryGiB, runtimeGiB } = config;

    // Use integer bytes. A tenth of a percent is one part per thousand.
    const rawBytes = Math.round(config.modelB * 1e9) * config.weightBits / 8;
    const overheadBytes = rawBytes / 1000 * Math.round(config.overheadPct * 10);
    const storedBytes = rawBytes + overheadBytes;
    const weightsGiB = storedBytes / GiB;

    // Full attention stores a key and a value for each head in every layer.
    const kvBytesPerToken = 2 * config.layers * config.kvHeads * config.headDim * config.kvBits / 8;
    const kvGiB = kvBytesPerToken * config.context * config.concurrency / GiB;
    const cacheCopies = config.replicateKv ? devices : 1;
    const aggregate = memoryBudget(weightsGiB, kvGiB * cacheCopies, runtimeGiB * devices, memoryGiB * devices);
    const perDevice = memoryBudget(weightsGiB / devices, aggregate.kvGiB / devices, runtimeGiB, memoryGiB);
    // Invert just the memory constraint. Disk, training context and performance
    // can impose separate limits. Compute the boundary before display rounding.
    const bytesPerPosition = kvBytesPerToken * config.concurrency * cacheCopies / devices;
    const freeBytes = (memoryGiB - runtimeGiB) * GiB - storedBytes / devices;
    const memoryTokenLimit = Math.max(0, Math.floor(freeBytes / bytesPerPosition));
    const disk = { ...budget(weightsGiB, config.diskGiB), requiredGB: storedBytes / GB };
    return {
        schema: 'hardware/1', config,
        rawWeightsGiB: rawBytes / GiB, overheadGiB: overheadBytes / GiB, weightsGiB,
        kvBytesPerToken, kvGiB, perDevice, aggregate, disk, memoryTokenLimit,
        fits: perDevice.fits && disk.fits, performance: 'unmeasured'
    };
}
