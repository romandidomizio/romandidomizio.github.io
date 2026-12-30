// The site controller owns both switches. This module never probes a service.
// The tab record contains deletion receipts, never event data or a user ID.
const key = 'portfolio-analytics';
const notice = 1;
const maxReceipts = 300;
// Same serialized width as the millisecond timestamp used at pagehide.
const active = 'active-page';
const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const receipt = id => typeof id === 'string' && id.length === 36 && idPattern.test(id);
const slugs = new Set(`index experience projects curiosity telemetry sugar education certifications about labs
    operations verification report inference memory simulation capacity ask portfolio privacy
    notes rover-windows evidence-change engineering playground pruning film`.split(/\s+/));
const pages = new Set(['/', ...Array.from(slugs, slug => '/' + slug + '.html')]);
const events = new Set(`page_view landing lab_open lab_action lab_complete case_view source_click video_play
    video_complete resume_click portfolio_export contact_click assistant_start client_error
    data_error web_vital assistant_fallback lab_fallback`.split(/\s+/));
const sources = new Set(['direct', 'internal', 'google', 'bing', 'github', 'linkedin', 'other', 'unknown']);
const campaigns = new Set(['none', 'application', 'profile', 'github', 'linkedin']);
const devices = new Set(['small', 'medium', 'large', 'unknown']);
const vitals = new Map([['lcp', 120000], ['inp', 120000], ['cls', 10000000]]);
const fields = new Set(['event', 'page', 'target', 'source', 'campaign', 'device', 'value']);
const canonical = path => path === '/index.html' ? '/' : path;

function payload(input, path) {
    if (!input || Object.getPrototypeOf(input) !== Object.prototype) return;
    const clean = Object.create(null);
    for (const field of Reflect.ownKeys(input)) {
        if (!fields.has(field)) return;
        const value = Object.getOwnPropertyDescriptor(input, field).value;
        if (value === undefined) return;
        clean[field] = value;
    }
    const { event, page, target = 'none', source = 'unknown', campaign = 'none',
        device = 'unknown', value = null } = clean;
    if (!events.has(event) || !pages.has(page) || canonical(page) !== canonical(path) ||
        !devices.has(device) || !sources.has(source) || !campaigns.has(campaign)) return;
    if (event !== 'landing' && (source !== 'unknown' || campaign !== 'none')) return;
    if (event === 'web_vital') {
        if (!vitals.has(target) || !Number.isInteger(value) || value < 0 || value > vitals.get(target)) return;
    } else if (value !== null || (target !== 'none' && !slugs.has(target))) return;
    return { event, page: canonical(page), target, source, campaign, device, value };
}

function optedOut(win) {
    try {
        const n = win.navigator;
        return [n.globalPrivacyControl, n.doNotTrack, n.msDoNotTrack, win.doNotTrack].some(
            flag => flag === true || flag === 1 || (typeof flag === 'string' && /^(1|yes|true)$/i.test(flag.trim()))
        );
    } catch { return true; }
}

function blank() {
    return { v: notice, choice: 'idle', landed: false, ids: [], handoff: active };
}

function restore(raw) {
    if (raw === null) return blank();
    if (raw.length > 16384) throw new Error('Invalid tab record');
    const saved = JSON.parse(raw);
    if (!saved || Object.keys(saved).length !== 5 || JSON.stringify(saved) !== raw ||
        !Number.isSafeInteger(saved.v) || typeof saved.landed !== 'boolean' ||
        !['granted', 'declined', 'pending', 'confirmed', 'empty'].includes(saved.choice) ||
        !Array.isArray(saved.ids) || saved.ids.length > maxReceipts || !saved.ids.every(receipt) ||
        (saved.handoff !== active && !Number.isSafeInteger(saved.handoff))) throw new Error('Invalid tab record');
    // sessionStorage can be copied into a new tab. Only the departing page
    // releases its choice and receipts. A live page's copy stays isolated.
    if (saved.handoff === active) return;
    saved.ids = [...new Set(saved.ids)];
    const age = Date.now() - saved.handoff;
    if (saved.v !== notice || age < 0 || age > 300000) {
        // Consume a rejected release even if the clock later catches up.
        return { ...saved, v: notice, choice: saved.ids.length ? 'pending' : 'declined', handoff: active };
    }
    if (saved.ids.length && saved.choice !== 'granted') saved.choice = 'pending';
    return { ...saved, handoff: active };
}

// Match the collector's complete, canonical acknowledgment. Stop reading as
// soon as it differs, including a duplicate field or a trailing byte.
async function accepted(response) {
    const expected = '{"v":1,"accepted":true}';
    const reader = response.body?.getReader();
    if (!reader) return false;
    let offset = 0;
    try {
        if (response.status !== 202 || response.redirected ||
            !/^application\/json(?:;\s*charset=utf-8)?$/i.test(response.headers.get('content-type') || '')) return false;
        while (true) {
            const { done, value } = await reader.read();
            if (done) return offset === expected.length;
            if (value.byteLength > expected.length - offset) return false;
            for (const byte of value) if (byte !== expected.charCodeAt(offset++)) return false;
        }
    } finally { reader.cancel().catch(() => {}); }
}

export function createConsent({ enabled = false, deletionEnabled = enabled, onChange = () => {} } = {}) {
    const win = globalThis.window;
    let origin;
    try {
        if (deletionEnabled === true && win?.isSecureContext && win.top === win && !win.opener &&
            typeof win.fetch === 'function' && typeof AbortController === 'function') {
            const current = win.location.origin;
            if (['http://127.0.0.1:8765', 'https://127.0.0.1:8765', 'https://romandidomizio.com'].includes(current)) origin = current;
        }
    } catch { /* A denied browser capability leaves both routes off. */ }
    deletionEnabled = Boolean(origin);
    try { enabled = enabled === true && deletionEnabled && typeof win.crypto?.randomUUID === 'function'; }
    catch { enabled = false; }

    const uploads = new Set();
    const deletions = new Set();
    let record = blank(), raw = null, storage = false, blocked = false;
    let suspended = false, closed = false, activeDelete, last;
    let owned = false, awaitingRelease = false;
    const running = () => !closed && !suspended;
    const permitted = () => running() && enabled && storage && !blocked && !activeDelete &&
        record.choice === 'granted';
    function snapshot() {
        return Object.freeze({
            enabled: enabled && running(), deletionEnabled: deletionEnabled && running(),
            granted: permitted(), declined: record.choice === 'declined', blocked, storage: storage && !awaitingRelease,
            pending: record.ids.length, deleting: Boolean(activeDelete),
            deletion: ['pending', 'confirmed', 'empty'].includes(record.choice) ? record.choice : 'idle',
            landed: permitted() && record.landed
        });
    }
    function notify() {
        const state = snapshot();
        if (last && Object.keys(state).some(k => state[k] !== last[k])) {
            last = state;
            try { onChange(state); } catch { /* Optional UI must not affect the page. */ }
        }
        return state;
    }
    function abort(requests) {
        for (const request of requests) request.abort();
        requests.clear();
    }
    function unavailable() {
        storage = false;
        if (record.choice === 'granted') record.choice = record.ids.length ? 'pending' : 'declined';
        abort(uploads);
    }
    function save(next) {
        try {
            if (win.sessionStorage.getItem(key) !== raw) throw new Error('Tab record changed');
            const serialized = JSON.stringify(next);
            win.sessionStorage.setItem(key, serialized);
            if (win.sessionStorage.getItem(key) !== serialized) throw new Error('Storage unavailable');
            raw = serialized;
            record = next;
            owned = true;
            return true;
        } catch {
            unavailable();
            return false;
        }
    }
    function stop(choice) {
        record.choice = choice;
        abort(uploads);
        if (storage || owned) save(record);
    }
    function claim(returning) {
        owned = false;
        try {
            raw = win.sessionStorage.getItem(key);
            const next = restore(raw);
            // Chromium can restore a cached page before it receives the other
            // document's pagehide write. Wait for the released tab record.
            awaitingRelease = returning && !next;
            record = next || blank();
            storage = true;
            if (record.choice !== 'idle') {
                owned = true;
                save(record);
            }
        } catch { unavailable(); }
    }
    function check() {
        if (!running() || !deletionEnabled) return;
        try {
            if (storage && raw !== win.sessionStorage.getItem(key)) {
                if (awaitingRelease) claim(true);
                else unavailable();
            }
        } catch { unavailable(); }
        blocked = optedOut(win);
        if (record.choice === 'granted' && (!enabled || blocked)) {
            if (enabled && blocked) withdraw();
            else stop(record.ids.length ? 'pending' : 'declined');
        }
    }
    function getState() {
        check();
        return notify();
    }
    function resume() {
        if (!deletionEnabled || closed) return;
        claim(suspended);
        suspended = false;
        getState();
    }
    function leave(event) {
        if (event?.isTrusted === false || !running()) return;
        suspended = true;
        activeDelete = undefined;
        abort(deletions);
        // In-flight navigation events may finish, but cannot change tab state.
        if (owned) save({ ...record, handoff: Date.now() });
    }
    function show(event) {
        if (!event.isTrusted) return;
        if (suspended) resume();
        else getState();
    }

    async function post(data, remove) {
        const requests = remove ? deletions : uploads;
        let controller, timer;
        try {
            const body = JSON.stringify(data);
            // Every permitted value is ASCII.
            if (body.length > (remove ? 8192 : 1024)) return false;
            controller = new AbortController();
            requests.add(controller);
            const signal = controller.signal;
            const canceled = new Promise(resolve => signal.addEventListener('abort', () => resolve(false), { once: true }));
            timer = setTimeout(() => controller.abort(), 4000);
            // Pin an absolute same-origin destination. WebKit can send a null
            // Origin with mode "same-origin" and a no-referrer policy.
            const request = win.fetch(origin + (remove ? '/api/events/delete' : '/api/events'), {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                credentials: 'omit', referrer: '', referrerPolicy: 'no-referrer', mode: 'cors',
                cache: 'no-store', redirect: 'error', keepalive: !remove, body, signal
            }).then(accepted);
            return await Promise.race([canceled, request]) && !signal.aborted;
        } catch { return false; }
        finally {
            clearTimeout(timer);
            requests.delete(controller);
        }
    }
    function grant() {
        check();
        if (enabled && running() && storage && !awaitingRelease && !blocked && !activeDelete && !permitted() &&
            record.choice !== 'pending' && !record.ids.length) {
            save({ ...blank(), choice: 'granted' });
        }
        return notify();
    }
    function decline() {
        if (running() && deletionEnabled && !awaitingRelease) stop(record.ids.length ? 'pending' : 'declined');
        return notify();
    }
    async function submit(input) {
        try {
            check();
            if (!permitted() || record.ids.length >= maxReceipts || uploads.size >= 8) return false;
            const data = payload(input, win.location.pathname);
            if (!data || (data.event === 'landing' && record.landed)) return false;
            const id = win.crypto.randomUUID();
            if (!receipt(id) || record.ids.includes(id)) return false;
            check();
            if (!permitted() || !save({ ...record, ids: [...record.ids, id],
                landed: record.landed || data.event === 'landing' })) return false;
            check();
            if (!permitted()) return false;
            return post({ v: 1, id, consent: true, ...data }, false);
        } catch { return false; }
        finally { notify(); }
    }

    async function removeBatch(ids, job) {
        if (!await post({ v: 1, ids }, true) || activeDelete !== job) return;
        const done = new Set(ids);
        record.ids = record.ids.filter(id => !done.has(id));
        if (storage || owned) save(record);
    }
    function withdraw() {
        if (!running() || !deletionEnabled || awaitingRelease) return Promise.resolve(snapshot());
        if (activeDelete) return activeDelete.promise;
        stop(record.ids.length ? 'pending' : 'empty');
        if (!record.ids.length) return Promise.resolve(notify());
        const job = {};
        activeDelete = job;
        const work = [];
        for (let i = 0; i < record.ids.length; i += 100) {
            work.push(removeBatch(record.ids.slice(i, i + 100), job));
        }
        job.promise = Promise.all(work).then(() => {
            if (activeDelete !== job) return snapshot();
            activeDelete = undefined;
            if (!record.ids.length) {
                record.choice = 'confirmed';
                if (storage || owned) save(record);
            }
            return notify();
        });
        notify();
        return job.promise;
    }
    function retry() {
        return record.choice === 'pending' ? withdraw() : Promise.resolve(getState());
    }

    const listeners = [
        [win, 'pagehide', leave], [win, 'pageshow', show], [win, 'focus', getState],
        [win, 'storage', getState], [win?.document, 'visibilitychange', getState]
    ];
    function shutdown() {
        leave();
        closed = true;
        abort(uploads);
        if (deletionEnabled) {
            for (const [target, name, handler] of listeners) target.removeEventListener(name, handler);
        }
    }
    if (deletionEnabled) {
        for (const [target, name, handler] of listeners) target.addEventListener(name, handler);
        resume();
    }
    last = snapshot();
    return Object.freeze({ getState, grant, decline, withdraw, retry, submit, shutdown });
}
