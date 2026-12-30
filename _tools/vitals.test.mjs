import assert from 'node:assert/strict';
import { test } from 'node:test';
import { observeVitals } from '../js/vitals.js';

const paint = 'largest-contentful-paint';
const layout = 'layout-shift';
const types = [paint, layout, 'event', 'first-input', 'visibility-state'];
const shift = (startTime, value, hadRecentInput = false) => ({ startTime, value, hadRecentInput });
const input = (interactionId, duration) => ({ interactionId, duration });

function page(configure = () => {}, onReport) {
    const listeners = new Map(), observers = [], streams = new Map(), samples = [];
    class Observer {
        static supportedEntryTypes = types;
        pending = [];
        disconnected = 0;
        reads = 0;
        constructor(callback) {
            this.callback = callback;
            observers.push(this);
        }
        observe(options) { streams.set(options.type, { observer: this, options }); }
        takeRecords() {
            this.reads++;
            return this.pending.splice(0);
        }
        disconnect() { this.disconnected++; }
    }
    const document = {
        visibilityState: 'visible',
        addEventListener(type, handler) { listeners.set(type, handler); },
        removeEventListener(type, handler) { if (listeners.get(type) === handler) listeners.delete(type); }
    };
    const performance = {
        interactionCount: 0,
        getEntriesByType: () => [],
        getEntriesByName: (name, type) => name === 'first-contentful-paint' && type === 'paint' ? [{}] : []
    };
    const win = { document, performance, PerformanceObserver: Observer };
    configure(win);
    const observer = type => streams.get(type).observer;
    function deliver(type, ...entries) {
        const current = observer(type);
        current.callback({ getEntries: () => entries }, current);
    }
    function hide(isTrusted = true) {
        document.visibilityState = 'hidden';
        listeners.get('visibilitychange')?.({ isTrusted });
    }
    function closed() {
        assert.equal(listeners.size, 0);
        for (const item of observers) assert.equal(item.disconnected, 1);
    }
    globalThis.window = win;
    try {
        const stop = observeVitals((...args) => {
            samples.push(args);
            onReport?.();
        });
        return { stop, hide, samples, observer, observers, streams, deliver, closed, performance, listeners };
    } finally { delete globalThis.window; }
}

test('Hidden, prerendered and previously hidden loads never start observation', () => {
    for (const configure of [
        w => w.document.visibilityState = 'hidden',
        w => w.document.prerendering = true,
        w => w.performance.getEntriesByType = () => [{ activationStart: 180 }],
        w => w.performance.getEntriesByType = type => type === 'visibility-state' ? [{ name: 'hidden' }] : [],
        w => delete w.PerformanceObserver,
        w => w.PerformanceObserver.supportedEntryTypes = [],
        w => w.performance.getEntriesByType = () => { throw new Error('Unavailable'); }
    ]) {
        const p = page(configure);
        assert.equal(p.observers.length, 0);
        assert.equal(p.listeners.size, 0);
        p.stop(true);
        assert.deepEqual(p.samples, []);
    }
    observeVitals(() => assert.fail('No browser'))(true);
});

test('A real hide drains queued records once and reports only aggregate numbers', () => {
    const p = page();
    const accessed = [];
    function restricted(data) {
        for (const key of ['name', 'id', 'element', 'target', 'sources', 'url', 'key', 'textContent']) {
            Object.defineProperty(data, key, { get() { accessed.push(key); } });
        }
        return data;
    }
    assert.deepEqual([...p.listeners.keys()], ['visibilitychange']);
    assert.ok([...p.streams.values()].every(s => s.options.buffered));
    assert.equal(p.streams.get('event').options.durationThreshold, 16);
    p.deliver(paint, restricted({ startTime: 240 }));
    p.observer(paint).pending.push(restricted({ startTime: 372.6 }));
    p.deliver(layout, restricted(shift(420, 0.0123454)));
    p.observer(layout).pending.push(restricted(shift(820, 0.0123454)));
    p.performance.interactionCount = 1;
    p.deliver('first-input', restricted(input(71, 8)));
    p.observer('event').pending.push(restricted(input(71, 48.7)));
    p.hide(false);
    assert.deepEqual(p.samples, []);
    p.hide();
    p.closed();
    p.hide();
    p.stop(true);
    assert.deepEqual(p.samples, [['lcp', 373], ['cls', 24691], ['inp', 49]]);
    assert.deepEqual(accessed, []);
});

test('Withdrawal discards pending data and even late observer callbacks cannot read or send it', () => {
    for (const flush of [undefined, false, 'true']) {
        const p = page();
        p.deliver(paint, { startTime: 49 });
        p.observer(layout).pending.push(shift(56, 0.025));
        p.stop(flush);
        let read = false;
        for (const observer of p.observers) {
            assert.equal(observer.reads, 0);
            observer.callback({ getEntries() { read = true; return []; } });
        }
        p.hide();
        p.stop(true);
        p.closed();
        assert.equal(read, false);
        assert.deepEqual(p.samples, []);
    }
});

test('Explicit finalization disconnects before submission and honors a withdrawal during reporting', () => {
    let detached;
    const p = page(undefined, () => {
        detached = !p.listeners.size && p.observers.every(observer => observer.disconnected);
        p.stop();
    });
    p.deliver(paint, { startTime: 103 });
    p.stop(true);
    p.hide();
    p.closed();
    assert.equal(detached, true);
    assert.deepEqual(p.samples, [['lcp', 103]]);
});

test('A zero CLS needs a paint and layout-shift support. INP needs an observed interaction', () => {
    for (const configure of [
        w => w.performance.getEntriesByName = () => [],
        w => w.PerformanceObserver.supportedEntryTypes = [paint],
        w => w.PerformanceObserver.prototype.observe = function ({ type }) {
            if (type === layout) throw new Error('Unavailable');
        }
    ]) {
        const p = page(configure);
        p.stop(true);
        p.closed();
        assert.deepEqual(p.samples, []);
    }
    const p = page();
    p.deliver(layout, shift(39, 0.08, true));
    p.deliver('event', input(0, 991));
    p.stop(true);
    assert.deepEqual(p.samples, [['cls', 0]]);
});

test('CLS uses the largest window with strict 1 s and 5 s boundaries and no recent input', () => {
    const p = page();
    p.deliver(layout, shift(100, 0.1), shift(950, 0.9, true), shift(1100, 0.04));
    for (const time of [2000, 2900, 3800, 4700, 5600, 6099]) p.deliver(layout, shift(time, 0.02));
    p.deliver(layout, shift(6100, 0.12), shift(7100, 0.14));
    p.stop(true);
    assert.deepEqual(p.samples, [['cls', 160000]]);
});

test('INP uses a single maximum per interaction and skips one for each full group of 50', () => {
    for (const [count, expected] of [[3, 392], [49, 392], [50, 280], [99, 280], [100, 64]]) {
        const p = page();
        p.performance.interactionCount = count;
        p.deliver('first-input', input(4, 360));
        p.deliver('event', input(4, 360), input(11, 280), input(4, 392), input(18, 64), input(11, 32));
        p.stop(true);
        assert.deepEqual(p.samples.at(-1), ['inp', expected]);
    }
    const p = page();
    p.performance.interactionCount = 1;
    p.deliver('first-input', input(7, 8));
    p.stop(true);
    assert.deepEqual(p.samples.at(-1), ['inp', 8]);
});

test('Long visits keep the slowest interactions, including a new peak for an evicted ID', () => {
    for (const count of [1599, 1600]) {
        const p = page();
        p.performance.interactionCount = count;
        for (let id = 1; id <= count; id++) p.deliver('event', input(id, id * 8));
        p.deliver('event', input(1, 16000));
        p.stop(true);
        if (count === 1599) assert.deepEqual(p.samples.at(-1), ['inp', (1599 - 30) * 8]);
        else assert.deepEqual(p.samples, [['cls', 0]]);
    }
});

test('Bounded ranking matches a full sort with tied peaks and interleaved events', () => {
    for (const count of [31, 32, 33, 51, 150, 499, 500, 930, 1599]) {
        const p = page();
        p.performance.interactionCount = count;
        const maxima = Array(count).fill(0);
        for (const factor of [13, 29, 47]) {
            for (let i = 0; i < count; i++) {
                const duration = 16 + 8 * (i * factor % 127);
                maxima[i] = Math.max(maxima[i], duration);
                p.deliver('event', input(i * 7 + 1, duration));
            }
        }
        p.stop(true);
        const ascending = maxima.sort((a, b) => a - b);
        assert.deepEqual(p.samples.at(-1), ['inp', ascending[Math.ceil(0.98 * count) - 1]]);
    }
});

test('Missing counts, prior interactions and unobservable ranks omit INP', () => {
    for (const configure of [
        w => delete w.performance.interactionCount,
        w => w.performance.interactionCount = 1,
        w => Object.defineProperty(w.performance, 'interactionCount', { get() { throw new Error('Denied'); } })
    ]) {
        const p = page(configure);
        assert.equal(p.streams.has('event'), false);
        p.stop(true);
        p.closed();
        assert.deepEqual(p.samples, [['cls', 0]]);
    }
    const p = page();
    p.performance.interactionCount = 50;
    p.deliver('event', input(1, 56));
    p.stop(true);
    assert.deepEqual(p.samples, [['cls', 0]]);
    const short = page();
    short.performance.interactionCount = 2;
    short.deliver('first-input', input(8, 0));
    short.stop(true);
    assert.deepEqual(short.samples, [['cls', 0]]);
});

test('Invalid and out-of-range measurements are omitted without clipping', () => {
    for (const invalid of [-1, '9', null, Infinity, NaN, 120001]) {
        const p = page();
        p.deliver(paint, { startTime: invalid });
        p.deliver(layout, shift(0, invalid));
        p.performance.interactionCount = 1;
        p.deliver('event', input(8, invalid));
        p.stop(true);
        assert.deepEqual(p.samples, []);
    }
    const p = page();
    p.performance.interactionCount = 1;
    p.deliver(paint, { startTime: 120000 });
    for (let t = 0; t < 10; t++) p.deliver(layout, shift(t, 1));
    p.deliver('event', input(8, 120000));
    p.stop(true);
    assert.deepEqual(p.samples, [['lcp', 120000], ['cls', 10000000], ['inp', 120000]]);
});

test('A lost batch or failed observer cannot create a partial metric or block other measurements', () => {
    const p = page(undefined, () => { throw new Error('Submission unavailable'); });
    p.deliver(paint, { startTime: 169 });
    p.observer(layout).callback({}, null, { droppedEntriesCount: 1 });
    p.observer('event').takeRecords = () => { throw new Error('Unavailable'); };
    p.stop(true);
    p.closed();
    assert.deepEqual(p.samples, [['lcp', 169]]);
});

test('A denied lifecycle listener and partial observer setup release all other streams', () => {
    const p = page(w => {
        w.document.addEventListener = () => { throw new Error('Denied'); };
        const subscribe = w.PerformanceObserver.prototype.observe;
        w.PerformanceObserver.prototype.observe = function (options) {
            if (options.type === 'first-input') throw new Error('Unavailable');
            subscribe.call(this, options);
        };
    });
    assert.equal(p.streams.size, 3);
    p.closed();
    p.stop(true);
    assert.deepEqual(p.samples, []);
});
