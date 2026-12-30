// This file is needed only for an explicitly configured service.
// Both requests go to fixed paths on the current origin.
import { exact, hasService, requireMatch } from './assistant-client.js';

const id = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const label = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/;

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

export async function health(version, signal) {
    requireMatch(hasService && id.test(version) && !signal.aborted);
    const response = await fetch(endpoint('/api/health'), options(signal));
    const h = await json(response);
    requireMatch(exact(h, ['v', 'ready', 'provider', 'model', 'corpus']) && h.v === 1 && h.ready === true &&
        ['openai', 'ollama'].includes(h.provider) && typeof h.model === 'string' && label.test(h.model) &&
        h.corpus === version);
    return Object.freeze({ ...h, fixture: response.headers.get('X-Portfolio-Fixture') === '1' });
}

export async function send(shown, task, requestId, body, signal, check) {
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
    return value.result;
}
