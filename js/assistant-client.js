const enabled = false;
import { withDeadline } from './deadline.js';
// A separately configured service is optional. There is no service discovery,
// inference, fallback to a second provider or billable retry in the static build.
let session;
const tasks = ['ask', 'job', 'scenario', 'report'];
const bytes = text => new TextEncoder().encode(text).length;
export const hasService = enabled;
export const exact = (obj, keys) => Boolean(obj && Object.getPrototypeOf(obj) === Object.prototype &&
    Object.keys(obj).length === keys.length && keys.every(k => Object.hasOwn(obj, k)));

export function requireMatch(ok) {
    if (!ok) throw new Error('Unverified service response');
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
                // A slow import can finish after cancellation. Recheck before
                // opening either endpoint, including the public health route.
                const api = await import('./assistant-http.js');
                check();
                const value = await fn(api, signal, check);
                check();
                return value;
            }, controller.signal, ms);
        } finally {
            if (controller === active) active = undefined;
        }
    }
    async function prepare(version) {
        if (!enabled || !globalThis.isSecureContext || !globalThis.crypto?.randomUUID) return null;
        try { return await bounded(4000, (api, signal) => api.health(version, signal)); }
        catch { return null; }
    }
    async function submit(shown, task, input, validate) {
        requireMatch(enabled && shown && tasks.includes(task) && !active && typeof validate === 'function');
        const requestId = crypto.randomUUID();
        session ??= crypto.randomUUID();
        const body = JSON.stringify({ v: 1, requestId, session, task, corpus: shown.corpus, input });
        requireMatch(bytes(body) <= 32768);
        return bounded(26000, async (api, signal, check) => {
            const result = await api.send(shown, task, requestId, body, signal, check);
            // Run the task-specific local validator before returning any result.
            const checked = validate(result);
            requireMatch(checked !== false && checked != null);
            return checked;
        });
    }
    return { cancel, prepare, submit };
}
