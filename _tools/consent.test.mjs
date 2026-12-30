import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';
import { createConsent } from '../js/consent.js';
import { labStep } from '../js/lab-ui.js';
import { observe } from '../js/observations.js';

// No server or credentials. The test tab's fetch function only records calls.
const origin = 'http://127.0.0.1:8765';
const page = '/telemetry.html';
const view = { event: 'page_view', page };
const acceptance = '{"v":1,"accepted":true}';
function reply(status = 202, body = acceptance, type = 'application/json') {
    return new Response(status === 204 ? null : body, { status, headers: { 'Content-Type': type } });
}

class Store {
    raw = null;
    denied = false;
    quota = Infinity;
    getItem() {
        if (this.denied) throw new Error('Denied');
        return this.raw;
    }
    setItem(name, value) {
        if (this.denied || value.length > this.quota) throw new Error('No room');
        this.raw = value;
    }
    read() { return JSON.parse(this.raw); }
    copy() { return Object.assign(new Store(), { raw: this.raw }); }
}

function tab({ store = new Store(), configure = () => {}, ...options } = {}) {
    const calls = [], states = [];
    const win = Object.assign(new EventTarget(), {
        navigator: {}, isSecureContext: true, document: new EventTarget(), sessionStorage: store,
        crypto: { randomUUID }, location: { origin, pathname: page, search: '?text=do-not-send' },
        respond: () => reply(),
        async fetch(url, init) {
            const call = { url, ...init, data: JSON.parse(init.body), saved: store.read() };
            calls.push(call);
            return win.respond(call);
        }
    });
    // Node-created events are untrusted. Invoke the actual handlers directly
    // to model a browser navigation and leave dispatchEvent for spoof checks.
    const lifecycle = new Map();
    win.addEventListener = (type, fn) => {
        if (type === 'pagehide' || type === 'pageshow') lifecycle.set(type, fn);
        EventTarget.prototype.addEventListener.call(win, type, fn);
    };
    win.transition = type => lifecycle.get(type)({ isTrusted: true });
    win.top = win;
    configure(win);
    globalThis.window = win;
    try {
        const client = createConsent({ enabled: true, onChange: state => states.push(state), ...options });
        return { win, calls, states, store, client };
    } finally { delete globalThis.window; }
}

function transport(call, remove = false) {
    assert.equal(call.url, origin + (remove ? '/api/events/delete' : '/api/events'));
    assert.equal(call.method, 'POST');
    assert.deepEqual(call.headers, { 'Content-Type': 'application/json' });
    assert.equal(call.mode, 'cors');
    assert.equal(call.cache, 'no-store');
    assert.equal(call.credentials, 'omit');
    assert.equal(call.referrer, '');
    assert.equal(call.referrerPolicy, 'no-referrer');
    assert.equal(call.redirect, 'error');
    assert.equal(call.keepalive, !remove);
    assert.ok(call.signal instanceof AbortSignal);
    assert.ok(Buffer.byteLength(call.body) <= (remove ? 8192 : 1024));
    assert.doesNotMatch(call.body, /do-not-send|[?#]|https?:/);
}

test('The static default and unsupported contexts cannot activate either route', async () => {
    assert.equal(createConsent().getState().enabled, false);
    for (const options of [
        { enabled: undefined }, { enabled: false }, { enabled: 'true', deletionEnabled: 'true' }, { deletionEnabled: false },
        ...['http://localhost:8765', 'https://127.0.0.1:8766', 'https://localhost:8765', 'https://romandidomizio.com.example', 'http://romandidomizio.com',
            'https://romandidomizio.com:8000', 'null'].map(url => ({ configure: w => w.location.origin = url })),
        ...[w => w.isSecureContext = false, w => w.top = {}, w => w.opener = {},
            w => delete w.fetch].map(configure => ({ configure }))
    ]) {
        const { client, calls, store } = tab(options);
        assert.equal(client.grant().granted, false);
        assert.equal(await client.submit(view), false);
        await client.withdraw();
        await client.retry();
        assert.equal(calls.length, 0);
        assert.equal(store.raw, null);
        client.shutdown();
    }
});

test('A fresh choice is explicit and applies only to future actions', async () => {
    const { client, calls, states, store } = tab();
    assert.equal(client.getState().granted, false);
    assert.equal(states.length, 0);
    assert.equal(store.raw, null);
    assert.equal(await client.submit(view), false);
    assert.equal(client.decline().declined, true);
    assert.equal(await client.submit(view), false);
    assert.equal(client.grant().granted, true);
    assert.equal(calls.length, 0);
    const landing = { event: 'landing', page, source: 'linkedin', campaign: 'application', device: 'medium' };
    assert.equal(await client.submit(landing), true);
    assert.equal(await client.submit(landing), false);
    assert.equal(await client.submit(view), true);
    assert.equal(calls.length, 2);
    const ids = calls.map(call => call.data.id);
    assert.notEqual(ids[0], ids[1]);
    for (const call of calls) {
        transport(call);
        assert.match(call.data.id, /^[a-f0-9-]{14}4[a-f0-9]{3}-[89ab][a-f0-9-]{16}$/);
        assert.ok(call.saved.ids.includes(call.data.id), 'receipt saved before dispatch');
    }
    assert.deepEqual(calls[0].data, { v: 1, id: ids[0], consent: true, ...landing, target: 'none', value: null });
    assert.deepEqual(calls[1].data, { v: 1, id: ids[1], consent: true, ...view,
        target: 'none', source: 'unknown', campaign: 'none', device: 'unknown', value: null });
    assert.doesNotMatch(store.raw, /linkedin|application|telemetry|medium|page_view/);
    assert.equal(client.getState().landed, true);
    assert.equal(client.getState().pending, 2);
    assert.ok(states.every(state => Object.isFrozen(state) && !JSON.stringify(state).includes(ids[0])));
});

test('Only known actions, current registered routes, and bounded integers pass', async () => {
    const { client, calls, win } = tab();
    client.grant();
    for (const event of ['lab_open', 'lab_action', 'lab_complete', 'case_view', 'source_click',
        'video_play', 'video_complete', 'resume_click', 'portfolio_export', 'contact_click',
        'assistant_start', 'assistant_fallback', 'lab_fallback', 'client_error', 'data_error']) {
        assert.equal(await client.submit({ event, page, target: 'telemetry', device: 'small' }), true);
    }
    for (const [target, max] of [['lcp', 120000], ['inp', 120000], ['cls', 10000000]]) {
        for (const value of [0, max]) {
            assert.equal(await client.submit({ event: 'web_vital', page, target, value }), true);
        }
        for (const value of [-1, null, 1.2, '3', NaN, Infinity, max + 1]) {
            assert.equal(await client.submit({ event: 'web_vital', page, target, value }), false);
        }
    }
    let seen = false;
    const before = calls.length;
    for (const bad of [
        null, false, [], Object.create(view), { page }, { event: 'page_view' },
        { page, get event() { seen = true; return 'page_view'; } },
        ...[{ event: 'unknown' }, { event: '__proto__' }, { event: 'web_vital', target: 'constructor', value: 0 },
            { target: 'lcp' }, { target: 'https://example.invalid/' }, { campaign: 'application' },
            { source: 'github' }, { event: 'landing', source: 'github.com' }, { value: 0 },
            { event: 'landing', campaign: 'arbitrary' }, { device: '390px' }, { page: '/ask.html' },
            { page: page + '?id=1' }, { page: page + '#private' }, { page: new String(page) },
            { consent: true }, { id: randomUUID() }, { v: 1 }, { extra: 'do-not-send' },
            { value: undefined }, { [Symbol()]: 'hidden' }, { toJSON() { return 'do-not-send'; } }]
            .map(change => ({ ...view, ...change }))
    ]) assert.equal(await client.submit(bad), false);
    assert.equal(seen, false);
    assert.equal(calls.length, before);
    for (const path of ['/404.html', '/training.html', '/missing/index.html', '/missing/pruning.html', '/pruning']) {
        win.location.pathname = path;
        assert.equal(await client.submit({ ...view, page: path }), false);
    }
    win.location.pathname = '/index.html';
    assert.equal(await client.submit({ ...view, page: '/' }), true);
    assert.equal(await client.submit({ ...view, page: '/index.html' }), true);
    assert.equal(calls.at(-1).data.page, '/');
});

test('Visible visits and first lab results reach the consented transport on each eligible route', async t => {
    const labs = new Set(['telemetry', 'operations', 'verification', 'report', 'inference',
        'memory', 'simulation', 'playground', 'capacity', 'pruning']);
    const files = readdirSync(new URL('../', import.meta.url))
        .filter(name => name.endsWith('.html') && !['404.html', 'training.html'].includes(name));
    for (const slug of labs) assert.ok(files.includes(slug + '.html'), slug);
    t.after(() => {
        for (const key of ['window', 'document', 'location', 'innerWidth']) delete globalThis[key];
    });
    for (const path of ['/', ...files.map(file => '/' + file)]) {
        const { win, client, calls } = tab();
        win.location.pathname = path;
        Object.assign(win.document, { visibilityState: 'visible', dispatchEvent: e => win.dispatchEvent(e) });
        Object.assign(globalThis, { window: win, document: win.document, location: win.location, innerWidth: 390 });
        client.grant();
        const pending = [];
        const stop = observe({ getState: client.getState, submit(input) { pending.push(client.submit(input)); } });
        labStep();
        labStep();
        stop();
        const route = path === '/index.html' ? '/' : path;
        const slug = route === '/' ? 'index' : route.slice(1, -5);
        const expected = [['page_view', 'none'], ['landing', 'none']];
        if (labs.has(slug)) expected.push(['lab_open', slug], ['lab_action', slug], ['lab_complete', slug]);
        if (['curiosity', 'sugar'].includes(slug)) expected.push(['case_view', slug]);
        assert.deepEqual(calls.map(({ data }) => [data.event, data.target]), expected, path);
        assert.ok((await Promise.all(pending)).every(Boolean), path);
        for (const call of calls) {
            transport(call);
            assert.equal(call.data.page, route);
            assert.equal(call.data.device, 'small');
        }
        client.shutdown();
    }
});

test('Missing capabilities, unavailable storage and invalid random IDs fail closed', async () => {
    for (const configure of [
        w => delete w.crypto.randomUUID,
        w => Object.defineProperty(w, 'sessionStorage', { get() { throw new Error('Blocked'); } }),
        w => w.sessionStorage.quota = 0,
        w => w.sessionStorage.setItem = () => {},
        w => w.sessionStorage.raw = '{',
        w => w.sessionStorage.raw = 'x'.repeat(16385)
    ]) {
        const { client, calls } = tab({ configure });
        assert.equal(client.grant().granted, false);
        assert.equal(await client.submit(view), false);
        assert.equal(calls.length, 0);
    }
    const { client, win, calls } = tab();
    client.grant();
    await client.submit(view);
    for (const id of [calls[0].data.id, 'text', randomUUID().toUpperCase(), randomUUID() + '\n', null]) {
        win.crypto.randomUUID = () => id;
        assert.equal(await client.submit(view), false);
    }
    win.crypto.randomUUID = () => { throw new Error('Unavailable'); };
    assert.equal(await client.submit(view), false);
    assert.equal(calls.length, 1);
});

test('GPC and current or legacy DNT block grants and dispatch, including late changes', async () => {
    for (const signal of [
        w => w.navigator.globalPrivacyControl = true, w => w.navigator.doNotTrack = '1',
        w => w.navigator.msDoNotTrack = 'yes', w => w.doNotTrack = 1,
        w => Object.defineProperty(w.navigator, 'doNotTrack', { get() { throw new Error(); } })
    ]) {
        const { client, calls } = tab({ configure: signal });
        assert.equal(client.getState().blocked, true);
        assert.equal(client.grant().granted, false);
        assert.equal(await client.submit(view), false);
        assert.equal(calls.length, 0);
    }
    const { client, win, calls } = tab();
    client.grant();
    await client.submit(view);
    win.respond = () => reply(429);
    win.navigator.globalPrivacyControl = true;
    win.dispatchEvent(new Event('focus'));
    assert.equal(client.getState().granted, false);
    assert.equal((await client.withdraw()).deletion, 'pending');
    for (let i = 0; i < 3; ++i) assert.equal(await client.submit(view), false);
    assert.equal(calls.length, 2);
    transport(calls[1], true);
    win.respond = () => reply();
    assert.equal((await client.retry()).deletion, 'confirmed');
    assert.equal(client.grant().granted, false);
    win.navigator.globalPrivacyControl = false;
    assert.equal(client.getState().granted, false);
    assert.equal(client.grant().granted, true);
    win.crypto.randomUUID = () => { win.navigator.doNotTrack = '1'; return randomUUID(); };
    assert.equal(await client.submit(view), false);
    assert.equal(calls.length, 3);
});

test('No event replay on outage. Receipt storage failure leaves prior IDs available for withdrawal', async () => {
    const { client, calls, win, store } = tab({ onChange() { throw new Error('Unrelated UI failure'); } });
    client.grant();
    for (const respond of [() => reply(204), () => reply(503), () => { throw new Error('Offline'); }]) {
        win.respond = respond;
        assert.equal(await client.submit(view), false);
    }
    assert.equal(calls.length, 3);
    store.quota = store.raw.length;
    assert.equal(await client.submit(view), false);
    assert.equal(client.getState().granted, false);
    assert.equal(client.getState().pending, 3);
    assert.equal(calls.length, 3);
    store.denied = true;
    win.respond = () => reply();
    assert.equal((await client.withdraw()).deletion, 'confirmed');
    assert.deepEqual(calls[3].data.ids, calls.slice(0, 3).map(call => call.data.id));
});

test('Withdrawal cancels outstanding events before a single batch and blocks reentry', async () => {
    const { client, calls, win } = tab();
    client.grant();
    let finish;
    win.respond = () => new Promise(resolve => { finish = resolve; });
    const uploading = client.submit(view);
    assert.equal(calls.length, 1);
    let abortedAtDelete;
    win.respond = () => { abortedAtDelete = calls[0].signal.aborted; return reply(); };
    const deleting = client.withdraw();
    assert.equal(client.getState().granted, false);
    assert.equal(client.grant().granted, false);
    assert.equal(client.withdraw(), deleting);
    assert.equal(client.retry(), deleting);
    assert.equal(abortedAtDelete, true);
    assert.equal(await client.submit(view), false);
    assert.equal((await deleting).deletion, 'confirmed');
    finish(reply());
    assert.equal(await uploading, false);
    assert.equal(calls.length, 2);
    transport(calls[1], true);
    assert.deepEqual(calls[1].data, { v: 1, ids: [calls[0].data.id] });
    assert.equal(client.getState().pending, 0);
    assert.equal((await client.withdraw()).deletion, 'empty');
    assert.equal(calls.length, 2);
});

test('HTTP status, response type, and the exact bounded acknowledgment all matter', async () => {
    const { client, calls, win, store } = tab();
    client.grant();
    await client.submit(view);
    const id = calls[0].data.id;
    for (const respond of [
        ...[200, 204, 400, 429, 503].map(status => () => reply(status)),
        ...['', '{}', '{"v":1,"accepted":false}', '{"v":1,"accepted":1}', '{"v":2,"accepted":true}',
            '{"v":1,"accepted":false,"accepted":true}', '{"v":1.0,"accepted":true}',
            '{"v":1,"accepted":true,"ids":[]}', acceptance + ' '.repeat(50000)].map(body => () => reply(202, body)),
        () => reply(202, acceptance, 'text/plain'), () => Object.defineProperty(reply(), 'redirected', { value: true }),
        () => { throw new Error('Unreachable'); }
    ]) {
        win.respond = respond;
        const result = await client.withdraw();
        assert.equal(result.deletion, 'pending');
        assert.equal(result.deleting, false);
        assert.equal(client.grant().granted, false);
        assert.deepEqual(store.read().ids, [id]);
        assert.deepEqual(calls.at(-1).data.ids, [id]);
    }
    win.respond = () => reply(202, new ReadableStream({ start(controller) {
        for (const byte of Buffer.from(acceptance)) controller.enqueue(Uint8Array.of(byte));
        controller.close();
    } }));
    assert.equal((await client.retry()).deletion, 'confirmed');
    assert.equal(client.getState().pending, 0);
    assert.equal(client.grant().granted, true);
});

test('Three batches at capacity. Partial failure keeps the whole affected batch for manual retry', async () => {
    const { client, calls, win, store } = tab();
    client.grant();
    for (let i = 0; i < 300; ++i) assert.equal(await client.submit(view), true);
    assert.equal(await client.submit(view), false);
    const ids = calls.map(call => call.data.id);
    const failed = ids.slice(100, 200);
    win.respond = call => reply(call.data.ids.includes(failed[0]) ? 429 : 202);
    const state = await client.withdraw();
    assert.equal(state.pending, 100);
    assert.equal(state.deletion, 'pending');
    assert.equal(state.granted, false);
    assert.equal(client.grant().granted, false);
    assert.deepEqual(store.read().ids, failed);
    assert.equal(calls.length, 303);
    for (let i = 0; i < 3; ++i) {
        const batch = calls[300 + i];
        transport(batch, true);
        assert.deepEqual(batch.data, { v: 1, ids: ids.slice(i * 100, (i + 1) * 100) });
    }
    win.respond = () => reply();
    assert.equal((await client.retry()).deletion, 'confirmed');
    assert.deepEqual(calls[303].data.ids, failed);
    assert.equal(store.read().ids.length, 0);
});

test('A stalled collector cannot block the visitor or replay an upload', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { client, win, calls } = tab();
    client.grant();
    win.respond = () => new Promise(() => {});
    const work = Array.from({ length: 8 }, () => client.submit(view));
    assert.equal(await client.submit(view), false);
    t.mock.timers.tick(4000);
    assert.deepEqual(await Promise.all(work), Array(8).fill(false));
    assert.ok(calls.every(call => call.signal.aborted));
    win.respond = () => reply(202, new ReadableStream({ start() {} }));
    const deleting = client.withdraw();
    t.mock.timers.tick(4000);
    assert.equal((await deleting).deletion, 'pending');
    assert.equal(client.getState().pending, 8);
    t.mock.timers.tick(30000);
    assert.equal(calls.length, 9);
});

test('Navigation and Back recheck the current tab. A copy cannot submit or delete the original receipts', async () => {
    const first = tab();
    first.client.grant();
    const landing = { event: 'landing', page, device: 'large' };
    await first.client.submit(landing);
    const duplicate = tab({ store: first.store.copy() });
    assert.equal(duplicate.client.getState().granted, false);
    assert.equal(duplicate.client.getState().pending, 0);
    assert.equal((await duplicate.client.withdraw()).deletion, 'empty');
    assert.equal(duplicate.calls.length, 0);
    assert.equal(first.client.getState().granted, true);
    first.win.transition('pagehide');
    assert.equal(await first.client.submit(view), false);
    const second = tab({ store: first.store });
    assert.equal(second.client.getState().granted, true);
    assert.equal(second.client.getState().landed, true);
    assert.equal(await second.client.submit(landing), false);
    await second.client.submit(view);
    assert.equal(second.client.getState().pending, 2);
    second.win.respond = () => reply(503);
    assert.equal((await second.client.withdraw()).deletion, 'pending');
    second.win.transition('pagehide');
    first.win.transition('pageshow');
    assert.equal(first.client.getState().granted, false);
    assert.equal(first.client.getState().pending, 2);
    assert.equal(first.client.getState().deletion, 'pending');
    assert.equal(await first.client.submit(view), false);
    assert.equal((await first.client.retry()).deletion, 'confirmed');
    assert.deepEqual(first.calls[1].data.ids, [first.calls[0].data.id, second.calls[0].data.id]);
    first.win.transition('pagehide');
    second.win.transition('pageshow');
    assert.equal(second.client.getState().granted, false);
    assert.equal(second.client.getState().pending, 0);
    assert.equal(second.client.getState().deletion, 'confirmed');
});

test('A stale or changed notice cannot grant consent. Deletion remains an explicit choice', async () => {
    const first = tab();
    first.client.grant();
    await first.client.submit(view);
    first.win.transition('pagehide');
    for (const change of [{ v: 0 }, { handoff: Date.now() - 300001 }, { handoff: Date.now() + 10000 }]) {
        const store = first.store.copy();
        store.raw = JSON.stringify({ ...store.read(), ...change });
        const { client, calls } = tab({ store });
        assert.equal(client.getState().granted, false);
        assert.equal(client.getState().pending, 1);
        assert.equal(await client.submit(view), false);
        assert.equal(calls.length, 0);
        assert.equal((await client.withdraw()).deletion, 'confirmed');
        assert.deepEqual(calls[0].data.ids, [first.calls[0].data.id]);
    }
    for (const options of [
        { enabled: false, deletionEnabled: true },
        { configure: w => delete w.crypto.randomUUID }
    ]) {
        const { client, calls } = tab({ store: first.store.copy(), ...options });
        assert.equal(client.grant().granted, false);
        assert.equal(client.getState().deletionEnabled, true);
        assert.equal(await client.submit(view), false);
        assert.equal(calls.length, 0);
        assert.equal((await client.withdraw()).deletion, 'confirmed');
        assert.equal(calls.length, 1);
        transport(calls[0], true);
    }
});

test('Interrupted withdrawal leaves every unresolved receipt in the next page', async () => {
    const { client, win, store } = tab();
    client.grant();
    await client.submit(view);
    let finish;
    win.respond = () => new Promise(resolve => { finish = resolve; });
    const old = client.withdraw();
    win.transition('pagehide');
    const next = tab({ store });
    assert.equal(next.client.getState().deletion, 'pending');
    assert.equal(next.calls.length, 0);
    await next.client.retry();
    next.client.grant();
    await next.client.submit(view);
    const latest = store.raw;
    finish(reply());
    await old;
    assert.equal(store.raw, latest);
    assert.equal(next.client.getState().granted, true);
    assert.equal(next.client.getState().pending, 1);
    next.client.shutdown();
    assert.equal(await next.client.submit(view), false);
    assert.equal(next.client.grant().granted, false);
});

test('Fresh storage checks override stale in-memory grants without trusting event payloads', async () => {
    const { client, calls, store, win } = tab();
    client.grant();
    await client.submit(view);
    const replacement = JSON.stringify({ ...store.read(), choice: 'declined' });
    store.raw = replacement;
    win.dispatchEvent(Object.assign(new Event('storage'), { newValue: '{"choice":"granted"}' }));
    assert.equal(await client.submit(view), false);
    assert.equal(client.grant().granted, false);
    assert.equal((await client.withdraw()).deletion, 'confirmed');
    assert.equal(calls.length, 2);
    assert.equal(store.raw, replacement);
});

test('A restored page can receive pageshow before the previous page releases the record', async () => {
    const first = tab();
    first.client.grant();
    await first.client.submit(view);
    first.win.transition('pagehide');
    const second = tab({ store: first.store });
    await second.client.submit(view);
    second.win.respond = () => reply(429);
    await second.client.withdraw();

    first.win.transition('pageshow');
    assert.equal(await first.client.submit(view), false);
    assert.equal(first.client.grant().granted, false);
    second.win.transition('pagehide');
    first.win.dispatchEvent(new Event('storage'));
    assert.equal(first.client.getState().granted, false);
    assert.equal(first.client.getState().deletion, 'pending');
    assert.equal(first.client.getState().pending, 2);
    await first.client.retry();
    assert.deepEqual(first.calls[1].data.ids, [first.calls[0].data.id, second.calls[0].data.id]);
    assert.equal(first.client.getState().pending, 0);
});

test('A full tab can still pass existing receipts to the next page for deletion', async () => {
    const first = tab();
    first.client.grant();
    await first.client.submit({ event: 'landing', page });
    first.store.quota = first.store.raw.length;
    assert.equal(await first.client.submit(view), false);
    first.win.transition('pagehide');
    const second = tab({ store: first.store });
    assert.equal(second.client.getState().granted, false);
    assert.equal(second.client.getState().deletion, 'pending');
    assert.equal(second.client.getState().pending, 1);
    assert.equal((await second.client.retry()).deletion, 'confirmed');
    assert.deepEqual(second.calls[0].data.ids, [first.calls[0].data.id]);
    assert.deepEqual(first.store.read().ids, []);
});

test('A new browser signal during tab handoff stops the grant and deletes once', async () => {
    const first = tab();
    first.client.grant();
    await first.client.submit(view);
    first.win.transition('pagehide');
    const second = tab({ store: first.store, configure(w) {
        w.navigator.doNotTrack = '1';
        w.respond = () => reply(429);
    } });
    assert.equal(second.client.getState().granted, false);
    assert.equal((await second.client.withdraw()).deletion, 'pending');
    assert.equal(second.calls.length, 1);
    transport(second.calls[0], true);
    second.win.transition('pagehide');
    const third = tab({ store: first.store, configure: w => w.navigator.globalPrivacyControl = true });
    assert.equal(third.calls.length, 0);
    assert.equal(third.client.getState().deletion, 'pending');
    assert.equal((await third.client.retry()).deletion, 'confirmed');
    assert.equal(third.calls.length, 1);
    assert.deepEqual(third.calls[0].data.ids, [first.calls[0].data.id]);
});

test('Recheck opt-out signals after recording the receipt, before starting an upload', async () => {
    const { client, calls, store, win } = tab();
    client.grant();
    const set = store.setItem.bind(store);
    store.setItem = (...args) => {
        set(...args);
        win.navigator.globalPrivacyControl = true;
    };
    assert.equal(await client.submit(view), false);
    assert.equal(calls.length, 1);
    transport(calls[0], true);
    assert.equal(client.getState().granted, false);
});

test('Only valid retained IDs may leave the tab on deletion', async () => {
    const source = tab();
    source.client.grant();
    await source.client.submit(view);
    source.win.transition('pagehide');
    const id = source.calls[0].data.id;
    for (const change of [{ ids: [id, 'do-not-send'] }, { ids: Array(301).fill(id) },
        { ids: [null] }, { ids: id }, { extra: 'do-not-send' }, { choice: 'yes' }, { landed: 'false' }]) {
        const store = source.store.copy();
        store.raw = JSON.stringify({ ...store.read(), ...change });
        const { client, calls } = tab({ store });
        assert.equal(client.grant().granted, false);
        await client.withdraw();
        assert.equal(calls.length, 0);
    }
    const store = source.store.copy();
    store.raw = JSON.stringify({ ...store.read(), ids: [id, id] });
    const { client, calls } = tab({ store });
    assert.equal((await client.withdraw()).deletion, 'confirmed');
    assert.deepEqual(calls[0].data.ids, [id]);
});

test('An old deletion cannot clobber a newer tab record', async () => {
    const { client, store, win } = tab();
    client.grant();
    await client.submit(view);
    let complete;
    win.respond = () => new Promise(resolve => { complete = resolve; });
    const pending = client.withdraw();
    const replacement = JSON.stringify({ ...store.read(), ids: [randomUUID()] });
    store.raw = replacement;
    complete(reply());
    await pending;
    assert.equal(store.raw, replacement);
    assert.equal(client.getState().granted, false);
});

test('Scripted lifecycle events cannot release or restore the grant', async () => {
    const { client, win, store, calls } = tab();
    win.transition('pageshow');
    client.grant();
    await client.submit(view);
    const live = store.raw;
    win.dispatchEvent(new Event('pagehide'));
    assert.equal(store.raw, live);
    assert.equal(tab({ store: store.copy() }).client.getState().granted, false);
    win.transition('pagehide');
    win.dispatchEvent(new Event('pageshow'));
    assert.equal(await client.submit(view), false);
    assert.equal(calls.length, 1);
});

test('The canonical HTTPS configuration stays same-origin with the offline transport', async () => {
    const approved = 'https://romandidomizio.com';
    const { client, calls } = tab({ configure: w => w.location.origin = approved });
    assert.equal(calls.length, 0);
    assert.equal(await client.submit(view), false);
    client.grant();
    await client.submit(view);
    await client.withdraw();
    assert.deepEqual(calls.map(c => c.url), [approved + '/api/events', approved + '/api/events/delete']);
});

test('Loopback TLS rehearsal uses its own origin for both routes', async () => {
    const tls = 'https://127.0.0.1:8765';
    const { client, calls } = tab({ configure: w => w.location.origin = tls });
    assert.equal(client.grant().granted, true);
    await client.submit(view);
    await client.withdraw();
    assert.deepEqual(calls.map(c => c.url), [tls + '/api/events', tls + '/api/events/delete']);
});

test('The off switch does not inspect optional browser capabilities or saved choices', async () => {
    const touched = [];
    const { client, calls } = tab({ enabled: false, configure(win) {
        for (const key of ['navigator', 'sessionStorage', 'fetch', 'crypto']) {
            Object.defineProperty(win, key, { get() { touched.push(key); throw new Error('Unavailable'); } });
        }
    } });
    client.grant();
    client.decline();
    await client.submit(view);
    await client.withdraw();
    await client.retry();
    client.shutdown();
    assert.deepEqual(touched, []);
    assert.equal(calls.length, 0);
});

test('An invalid future grant with no receipts cannot revive when the clock catches up', t => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    const first = tab();
    first.client.grant();
    first.win.transition('pagehide');
    const store = first.store;
    store.raw = JSON.stringify({ ...store.read(), handoff: Date.now() + 5000 });
    const second = tab({ store });
    assert.equal(second.client.getState().granted, false);
    second.win.transition('pagehide');
    t.mock.timers.tick(5000);
    assert.equal(tab({ store }).client.getState().granted, false);
});
