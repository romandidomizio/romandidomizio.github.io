const enabled = false;
import { withDeadline } from './deadline.js';
// A separately configured service is optional. There is no service discovery,
// inference, fallback to a second provider or billable retry in the static build.
let session;
const id = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const label = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/;
const tasks = ['ask', 'job', 'scenario', 'report'];
const bytes = text => new TextEncoder().encode(text).length;
export const hasService = enabled;
export const exact = (obj, keys) => Boolean(obj && Object.getPrototypeOf(obj) === Object.prototype &&
    Object.keys(obj).length === keys.length && keys.every(k => Object.hasOwn(obj, k)));

function requireMatch(ok) {
    if (!ok) throw new Error('Unverified service response');
}

async function json(response) {
    requireMatch(response.status === 200 && /^application\/json(?:;|$)/i.test(response.headers.get('content-type') || ''));
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let length = 0, text = '';
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            length += value.byteLength;
            requireMatch(length <= 32768);
            text += decoder.decode(value, { stream: true });
        }
        text += decoder.decode();
    } finally { await reader.cancel().catch(() => {}); }
    // Replies use only ASCII IDs, booleans and integers. Reject duplicate
    // object keys, non-canonical numbers and escaped or disguised ID strings.
    const value = JSON.parse(text);
    requireMatch(JSON.stringify(value) === text.replace(/"(?:\\.|[^"\\])*"|\s+/g, t => t[0] === '"' ? t : ''));
    return value;
}

// Bind the URL to this document even if a <base> is added. With no-referrer,
// WebKit can send a null Origin for a POST in same-origin fetch mode. CORS
// mode preserves the Origin check on this fixed same-origin URL.
const endpoint = path => new URL(path, location.origin);
const options = signal => ({
    signal, cache: 'no-store', credentials: 'omit', referrer: '', referrerPolicy: 'no-referrer', redirect: 'error', mode: 'cors'
});

async function health(version, signal) {
    const response = await fetch(endpoint('/api/health'), options(signal));
    const h = await json(response);
    requireMatch(exact(h, ['v', 'ready', 'provider', 'model', 'corpus']) && h.v === 1 && h.ready === true &&
        ['openai', 'ollama'].includes(h.provider) && typeof h.model === 'string' && label.test(h.model) &&
        h.corpus === version && id.test(version));
    return Object.freeze({ ...h, fixture: response.headers.get('X-Portfolio-Fixture') === '1' });
}

export function disclosure(h) {
    if (h.fixture) return 'Provider fixture · Isolated test. Responses are synthetic.';
    return h.provider === 'openai'
        ? 'OpenAI · ' + h.model + '. OpenAI may retain submitted content for abuse monitoring for up to 30 days or longer for legal or safety reasons.'
        : 'Ollama · ' + h.model + '. Inference runs on the site operator’s private host. Host logs are separate from the site.';
}

export function liveClient() {
    let active;
    function cancel(clear = false) {
        active?.abort();
        active = undefined;
        if (clear) session = undefined;
    }
    async function bounded(ms, fn) {
        cancel();
        const controller = active = new AbortController();
        try {
            return await withDeadline(async signal => {
                const check = () => requireMatch(active === controller && !signal.aborted);
                const value = await fn(signal, check);
                check();
                return value;
            }, controller.signal, ms);
        } finally {
            if (controller === active) active = undefined;
        }
    }
    async function prepare(version) {
        if (!enabled || !globalThis.isSecureContext || !globalThis.crypto?.randomUUID) return null;
        try { return await bounded(4000, signal => health(version, signal)); }
        catch { return null; }
    }
    async function submit(shown, task, input, validate) {
        requireMatch(enabled && shown && tasks.includes(task) && !active && typeof validate === 'function');
        const requestId = crypto.randomUUID();
        session ??= crypto.randomUUID();
        const body = JSON.stringify({ v: 1, requestId, session, task, corpus: shown.corpus, input });
        requireMatch(bytes(body) <= 32768);
        return bounded(26000, async (signal, check) => {
            const h = await health(shown.corpus, signal);
            check();
            requireMatch(h.provider === shown.provider && h.model === shown.model && h.fixture === shown.fixture);
            const response = await fetch(endpoint('/api/assist'), { ...options(signal), method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Portfolio-Provider': h.provider + '/' + h.model }, body });
            requireMatch((response.headers.get('X-Portfolio-Fixture') === '1') === h.fixture);
            const value = await json(response);
            check();
            requireMatch(exact(value, ['v', 'requestId', 'task', 'corpus', 'provider', 'model', 'mode', 'result']) &&
                value.v === 1 && value.requestId === requestId && value.task === task &&
                value.corpus === h.corpus && value.provider === h.provider && value.model === h.model && value.mode === 'live');
            // Run the task-specific local validator before returning any result.
            const checked = validate(value.result);
            requireMatch(checked !== false && checked != null);
            return checked;
        });
    }
    return { cancel, prepare, submit };
}
