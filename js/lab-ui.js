import { inputs } from './data-integrity.js';

// Small, CSP-compatible UI primitives. Data is always written as text.
export const byId = id => document.getElementById(id);
export const fmt = n => n.toLocaleString('en-US');
export function rate(n) {
    if (n == null) return 'Unavailable';
    const formatted = (100 * n).toFixed(1);
    if (n < 1 && formatted === '100.0') return '>99.9%';
    if (n > 0 && formatted === '0.0') return '<0.1%';
    return formatted + '%';
}

// Reflow can move a focused button outside the viewport at large text sizes.
// Don't reposition the page if the visitor has moved on in the meantime.
export function keepInView(control) {
    if (!control || control !== document.activeElement) return;
    requestAnimationFrame(() => {
        if (control !== document.activeElement || !control.isConnected) return;
        const box = control.getBoundingClientRect();
        if (box.top < 4 || box.bottom > innerHeight - 4) {
            control.scrollIntoView({ block: 'nearest', behavior: 'instant' });
        }
    });
}

// The simulator counts in hundred-millionths of a dollar. Preserve small
// differences near a budget boundary without exposing floating point noise.
export const dollars = value => value.toFixed(8).replace(/(\.\d{2}\d*?)0+$/, '$1');

export function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    // A fresh run owns its controls. Browser history can otherwise restore a
    // prior tab's form values after a new computation has already rendered.
    if (['input', 'select', 'textarea'].includes(tag)) node.setAttribute('autocomplete', 'off');
    for (const [key, value] of Object.entries(attrs)) {
        if (value !== null && value !== undefined && value !== false) node.setAttribute(key, value === true ? '' : value);
    }
    for (const child of children.flat()) if (child != null) node.append(child);
    return node;
}

export function tableRow(cells, head = false) {
    return el('tr', {}, cells.map((value, i) =>
        head ? el('th', { scope: 'col' }, value) :
            i ? el('td', {}, value) : el('th', { scope: 'row' }, value)));
}

export function table(caption, names, rows) {
    const content = el('table', {}, el('caption', {}, caption), el('thead', {}, tableRow(names, true)),
        el('tbody', {}, rows.map(row => tableRow(row))));
    return el('div', { class: 'lab-scroll', role: 'region', 'aria-label': caption, tabindex: 0 }, content);
}

export function download(filename, report, mime = 'application/json') {
    const body = typeof report === 'string' ? report : JSON.stringify(report, null, 2);
    const link = el('a', { download: filename, href: URL.createObjectURL(new Blob([body], { type: mime })) });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

// These lifecycle notifications carry no inputs, answers or identifiers.
// The static site does not load a collector.
export function labStep(stage = 'result') {
    document.dispatchEvent(new Event('lab:' + stage));
}

// An asynchronous task gets a private completion target. Only observers
// present at the start can hear its outcome. Nothing is queued for replay.
export function startTask(type = 'lab') {
    const target = new EventTarget();
    document.dispatchEvent(new CustomEvent(type + ':task', { detail: target }));
    return stage => target.dispatchEvent(new Event(stage));
}

export function dataUnavailable() {
    if (typeof document !== 'undefined') document.dispatchEvent(new Event('portfolio:data-error'));
}

// Stop sibling requests together. The race also bounds work like import()
// that can finish late even after its caller leaves the experiment.
export async function withDeadline(start, parent) {
    if (parent?.aborted) throw parent.reason;
    const attempt = new AbortController();
    const { signal } = attempt;
    const abort = () => attempt.abort();
    parent?.addEventListener('abort', abort);
    const timer = setTimeout(abort, 9000);
    try {
        const stopped = new Promise((_, reject) => {
            signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
        return await Promise.race([(async () => start(signal))(), stopped]);
    } catch (error) {
        abort();
        throw error;
    } finally {
        clearTimeout(timer);
        parent?.removeEventListener('abort', abort);
    }
}

export async function loadJSON(path, signal) {
    try {
        return await readData(path, signal);
    } catch (error) {
        if (!signal?.aborted) dataUnavailable();
        throw error;
    }
}

async function readData(path, signal) {
    if (!Object.hasOwn(inputs, path)) throw new Error('Unknown data');
    const response = await fetch(path, { credentials: 'omit', signal, integrity: inputs[path] });
    if (!response.ok) throw new Error('Unavailable data');
    return response.json();
}

// Presentation stays in the page so controls, context and keyboard behavior survive.
export function enablePresentation(root = byId('main'), button = byId('present')) {
    if (!button) return;
    let from;
    function toggle(active) {
        if (active) from = { x: scrollX, y: scrollY };
        document.body.classList.toggle('presenting', active);
        root.classList.toggle('is-presenting', active);
        button.textContent = active ? 'Exit focus view' : 'Focus view';
        button.setAttribute('aria-pressed', String(active));
        button.focus({ preventScroll: true });
        if (active) root.scrollIntoView({ block: 'start', behavior: 'instant' });
        else if (from) window.scrollTo({ ...from, left: from.x, top: from.y, behavior: 'instant' });
    }
    button.hidden = false;
    button.addEventListener('click', () => toggle(!root.classList.contains('is-presenting')));
    document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && root.classList.contains('is-presenting') && !document.querySelector('dialog[open]')) {
            e.preventDefault();
            toggle(false);
        }
    });
    window.addEventListener('pagehide', () => {
        if (root.classList.contains('is-presenting')) toggle(false);
    });
}

export function seedGenerator(value) {
    if (!Number.isSafeInteger(value) || value < 0 || value > 999999) throw new RangeError('Seed must be 0 to 999999.');
    let seed = value;
    return () => {
        seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
        return seed / 4294967296;
    };
}

export { copyLink } from './copy.js';
