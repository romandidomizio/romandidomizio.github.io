import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateHardware, hardwareDefaults, hardwareFields } from '../js/hardware-engine.js';

const bytes = gib => gib * 1_073_741_824;

test('70B example counts 32 weights per block, one scale and distinct K and V tensors', () => {
    const r = estimateHardware();
    assert.equal(r.schema, 'hardware/1');
    assert.equal(r.performance, 'unmeasured');
    assert.deepEqual(r.config, hardwareDefaults);
    // 2,187,500,000 blocks, each with 16 bytes of weights and a two-byte scale.
    assert.equal(bytes(r.rawWeightsGiB), 35_000_000_000);
    assert.equal(bytes(r.overheadGiB), 4_375_000_000);
    assert.equal(bytes(r.weightsGiB), 39_375_000_000);
    assert.equal(r.disk.requiredGB, 39.375);
    assert.equal(r.disk.requiredGiB, r.weightsGiB);
    assert.equal(r.disk.fits, true);
    // 2 KiB of keys and 2 KiB of values per layer across 80 layers.
    assert.equal(r.kvBytesPerToken, 327_680);
    assert.equal(r.kvGiB, 10);
    assert.deepEqual(r.perDevice, r.aggregate);
    assert.equal(bytes(r.perDevice.requiredGiB), 52_259_901_888);
    assert.equal(bytes(r.perDevice.headroomGiB), -720_294_336);
    assert.equal(r.perDevice.fits, false);
    assert.equal(r.fits, false);
});

test('one decimal GB and one binary MiB of cache occupy a single RAM or unified pool', () => {
    const config = {
        modelB: 1, weightBits: 8, overheadPct: 0, layers: 2, kvHeads: 2, headDim: 16,
        kvBits: 16, context: 4096, concurrency: 1, memoryGiB: 1, runtimeGiB: 0, diskGiB: 1
    };
    for (const memory of ['ram', 'unified', 'vram']) {
        const r = estimateHardware({ ...config, memory });
        assert.equal(r.disk.requiredGB, 1);
        assert.equal(r.weightsGiB, 0.9313225746154785);
        assert.equal(r.kvBytesPerToken, 256);
        assert.equal(r.kvGiB, 1 / 1024);
        assert.equal(bytes(r.aggregate.requiredGiB), 1_001_048_576);
        assert.equal(r.aggregate.availableGiB, 1);
        assert.equal(r.fits, true);
    }
});

test('halving any cache factor saves 5 GiB on the default machine without changing disk', () => {
    const original = estimateHardware();
    for (const key of ['layers', 'kvHeads', 'headDim', 'kvBits', 'context', 'concurrency']) {
        const r = estimateHardware({ [key]: hardwareDefaults[key] / 2 });
        assert.equal(r.kvGiB, 5, key);
        assert.equal(r.aggregate.headroomGiB - original.aggregate.headroomGiB, 5, key);
        assert.deepEqual(r.disk, original.disk);
        assert.equal(r.fits, true);
    }
    assert.equal(estimateHardware({ overheadPct: 0 }).disk.requiredGB, 35);
    assert.equal(estimateHardware({ weightBits: 8 }).disk.requiredGB, 78.75);
    assert.equal(estimateHardware({ modelB: 35 }).disk.requiredGB, 19.6875);
});

test('a balanced split shares weights, pays each runtime reserve and optionally replicates KV', () => {
    const layout = { devices: 2, memoryGiB: 28 };
    const split = estimateHardware(layout);
    const copies = estimateHardware({ ...layout, replicateKv: true });
    for (const r of [split, copies]) {
        assert.equal(bytes(r.perDevice.weightsGiB), 19_687_500_000);
        assert.equal(r.perDevice.runtimeGiB, 2);
        assert.equal(r.aggregate.runtimeGiB, 4);
        assert.equal(r.aggregate.availableGiB, 56);
        assert.equal(r.aggregate.requiredGiB, 2 * r.perDevice.requiredGiB);
        assert.equal(r.disk.requiredGB, 39.375);
        assert.equal(r.kvGiB, 10);
    }
    assert.equal(split.perDevice.kvGiB, 5);
    assert.equal(split.fits, true);
    assert.equal(copies.perDevice.kvGiB, 10);
    assert.equal(copies.aggregate.kvGiB, 20);
    assert.equal(copies.fits, false);
    // The same aggregate memory can change the answer due to the extra reserve.
    assert.equal(estimateHardware({ memoryGiB: 50 }).fits, true);
    assert.equal(estimateHardware({ devices: 2, memoryGiB: 25 }).fits, false);
});

test('one extra token per conversation can change the decision below display precision', () => {
    const enough = estimateHardware({ context: 7642 });
    const short = estimateHardware({ context: 7643 });
    assert.equal(bytes(enough.perDevice.headroomGiB), 601_664);
    assert.equal(bytes(short.perDevice.headroomGiB), -709_056);
    assert.equal(enough.perDevice.requiredGiB.toFixed(2), '48.00');
    assert.equal(short.perDevice.requiredGiB.toFixed(2), '48.00');
    assert.equal(enough.fits, true);
    assert.equal(short.fits, false);
});

test('exact equal budgets fit, while disk alone or memory alone can fail', () => {
    // 838,860,800,000 stored bytes plus a 256 MiB cache.
    const exact = {
        modelB: 1638.4, overheadPct: 2.4, layers: 32, context: 2048, concurrency: 1,
        memoryGiB: 781.5, runtimeGiB: 0, diskGiB: 781.25
    };
    const r = estimateHardware(exact);
    assert.equal(r.perDevice.headroomGiB, 0);
    assert.equal(r.disk.headroomGiB, 0);
    assert.equal(r.fits, true);
    const disk = estimateHardware({ ...exact, diskGiB: 781 });
    assert.equal(disk.disk.headroomGiB, -0.25);
    assert.equal(disk.perDevice.fits, true);
    assert.equal(disk.fits, false);
    const memory = estimateHardware({ ...exact, runtimeGiB: 0.25 });
    assert.equal(memory.disk.fits, true);
    assert.equal(memory.perDevice.fits, false);
    assert.equal(memory.fits, false);
});

test('split constraints reject impossible layouts in this model', () => {
    for (const memory of ['unified', 'ram']) {
        assert.throws(() => estimateHardware({ memory, devices: 2 }), /one device/);
    }
    for (const kvHeads of [1, 6]) {
        assert.throws(() => estimateHardware({ devices: 4, kvHeads }), /divides/);
        const r = estimateHardware({ devices: 4, kvHeads, replicateKv: true });
        assert.equal(r.perDevice.kvGiB, r.kvGiB);
    }
});

test('malformed, inherited, hidden and unknown settings fail without invoking getters', () => {
    let accessed = false;
    const getter = { get modelB() { accessed = true; return 8; } };
    const hidden = Object.defineProperty({}, 'modelB', { value: 8 });
    for (const bad of [
        null, false, 1, '', [], new Date(0), Object.create({ context: 1 }), { mystery: 1 },
        { constructor: 0 }, JSON.parse('{"__proto__":{}}'), { [Symbol()]: 0 }, hidden, getter
    ]) {
        assert.throws(() => estimateHardware(bad), TypeError);
    }
    assert.equal(accessed, false);
    assert.deepEqual(estimateHardware(Object.create(null)), estimateHardware());
});

test('field metadata and validation agree on bounds, precision and types', () => {
    assert.deepEqual(Object.keys(hardwareFields), Object.keys(hardwareDefaults));
    assert.throws(() => estimateHardware({ modelB: 0.8999999999999999 }), RangeError);
    assert.throws(() => estimateHardware({ overheadPct: 1.7000000000000002 }), RangeError);
    for (const [key, field] of Object.entries(hardwareFields)) {
        assert.ok(field.help && field.label);
        const set = value => estimateHardware({ [key]: value });
        const invalid = [null, undefined, [], {}, '1', NaN, Infinity, -Infinity, 1n];
        if (field.type === 'number') {
            for (const value of [field.min, field.min + field.step, field.max]) {
                assert.equal(set(value).config[key], value);
            }
            invalid.push(field.min - field.step, field.max + field.step, field.step / 2 + field.min, false);
        } else if (field.type === 'select') {
            for (const value of field.options) assert.equal(set(value).config[key], value);
            invalid.push(-1, false, 'VRAM', '4');
        } else {
            assert.equal(field.type, 'checkbox');
            invalid.push(0, 1, 'true');
        }
        for (const value of invalid) assert.throws(() => set(value), RangeError, key);
    }
});

test('minimum dimensions and maximum replicated cache retain integer byte accounting', () => {
    for (const config of [
        { modelB: 0.1, weightBits: 2, overheadPct: 0.1, layers: 1, kvHeads: 1, headDim: 1,
            context: 1, concurrency: 1, kvBits: 8, devices: 8, replicateKv: true, runtimeGiB: 0 },
        { modelB: 2048, weightBits: 32, overheadPct: 100, layers: 256, kvHeads: 128, headDim: 256,
            context: 262144, concurrency: 32, kvBits: 32, devices: 8, replicateKv: true, runtimeGiB: 256 }
    ]) {
        const r = estimateHardware(config);
        const small = config.layers === 1;
        const weights = small ? 25_025_000 : 16_384_000_000_000;
        const kv = small ? 2 : 2 ** 49;
        const runtime = small ? 0 : 2 ** 38;
        assert.equal(bytes(r.perDevice.requiredGiB), weights / 8 + kv + runtime);
        assert.equal(bytes(r.aggregate.requiredGiB), weights + 8 * (kv + runtime));
        assert.ok(Number.isSafeInteger(bytes(r.aggregate.requiredGiB)));
        assert.deepEqual(JSON.parse(JSON.stringify(r)), r);
    }
});

test('reruns and resets do not share mutable results or alter the input', () => {
    const baseline = estimateHardware();
    const input = Object.freeze({ concurrency: 2, diskGiB: -0 });
    const first = estimateHardware(input);
    const replay = JSON.parse(JSON.stringify(first));
    assert.deepEqual(estimateHardware(replay.config), first);
    first.config.concurrency = 9;
    first.aggregate.kvGiB = 20;
    assert.deepEqual(estimateHardware(input), replay);
    assert.deepEqual(estimateHardware(), baseline);
});

test('the memory-only token limit is inclusive, independent of disk and never used as a model context limit', () => {
    assert.equal(estimateHardware().memoryTokenLimit, 7642);
    assert.equal(estimateHardware({ diskGiB: 0 }).memoryTokenLimit, 7642);
    assert.equal(estimateHardware({ memoryGiB: 2 }).memoryTokenLimit, 0);
    assert.ok(estimateHardware({ memoryGiB: 4096 }).memoryTokenLimit > hardwareFields.context.max);
    for (const devices of [1, 2, 4, 8]) for (const replicateKv of [false, true]) {
        for (const memoryGiB of [0, 16, 25, 28, 48, 96, 120]) for (const concurrency of [1, 2, 4, 32]) {
            const config = { devices, replicateKv, memoryGiB, concurrency };
            const n = estimateHardware(config).memoryTokenLimit;
            const { max } = hardwareFields.context;
            assert.ok(Number.isSafeInteger(n) && n >= 0);
            if (n) assert.ok(estimateHardware({ ...config, context: Math.min(n, max) }).perDevice.fits);
            if (n < max) assert.ok(!estimateHardware({ ...config, context: n + 1 }).perDevice.fits);
        }
    }
});
