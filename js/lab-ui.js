import { inputs } from './data-integrity.js';

// Small, CSP-compatible UI primitives. Data is always written as text.
export const byId = id => document.getElementById(id);

// Group whole counts without initializing Intl on first paint.
export function fmt(n) {
    return Number.isSafeInteger(n) && !Object.is(n, -0)
        ? String(n).replace(/\B(?=(?:\d{3})+$)/g, ',')
        : n.toLocaleString('en-US');
}

export function rate(n) {
    if (n == null) return 'Unavailable';
    const formatted = (100 * n).toFixed(1);
    if (n < 1 && formatted === '100.0') return '>99.9%';
    if (n > 0 && formatted === '0.0') return '<0.1%';
    return formatted + '%';
}

// Keep focus visible after reflow unless the visitor has moved on.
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

// Preserve the simulator’s $0.00000001 cost units near budget boundaries.
export const dollars = value => value.toFixed(8).replace(/(\.\d{2}\d*?)0+$/, '$1');

export function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    // History can restore stale values after the new run has rendered.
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

// Only observers present at the start receive the outcome. No replay.
export function startTask(type = 'lab') {
    const target = new EventTarget();
    document.dispatchEvent(new CustomEvent(type + ':task', { detail: target }));
    return stage => target.dispatchEvent(new Event(stage));
}

export function dataUnavailable() {
    if (typeof document !== 'undefined') document.dispatchEvent(new Event('portfolio:data-error'));
}

// Only the active view reports failure, once per rejected group of inputs.
export function verifiedLoader(pins) {
    return async (path, signal) => {
        if (typeof path !== 'string' || !Object.hasOwn(pins, path)) throw new Error('Unknown data');
        const response = await fetch(path, { credentials: 'omit', signal, integrity: pins[path] });
        if (!response.ok) throw new Error('Unavailable data');
        return response.json();
    };
}

export const loadJSON = verifiedLoader(inputs);

// Presentation stays in the page so controls, context and keyboard behavior survive.
export function enablePresentation(root = byId('main'), button = byId('present')) {
    if (!button) return;
    let from;
    function toggle(active) {
        if (active) from = { left: scrollX, top: scrollY, behavior: 'instant' };
        document.body.classList.toggle('presenting', active);
        root.classList.toggle('is-presenting', active);
        button.textContent = active ? 'Exit focus view' : 'Focus view';
        button.setAttribute('aria-pressed', String(active));
        button.focus({ preventScroll: true });
        if (active) root.scrollIntoView({ block: 'start', behavior: 'instant' });
        else if (from) window.scrollTo(from);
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
