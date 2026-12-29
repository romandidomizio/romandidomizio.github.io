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

export async function loadJSON(path, signal) {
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

export function copyLink(button, makeURL) {
    const status = el('span', { role: 'status', class: 'lab-copy-status' });
    button.after(status);
    let timer;
    button.addEventListener('click', async () => {
        clearTimeout(timer);
        const link = makeURL();
        try {
            await navigator.clipboard.writeText(link);
            status.textContent = 'Link copied';
            timer = setTimeout(() => { status.textContent = ''; }, 4500);
        } catch {
            const field = el('input', { readonly: true, 'aria-label': 'Link to copy', value: link });
            status.replaceChildren('Select and copy this link ', field);
            field.select();
        }
    });
}
