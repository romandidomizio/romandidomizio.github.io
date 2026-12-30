// Render the same limits and labels used by the local simulation engines.
import { el, byId } from './lab-ui.js';

export function controls(fields, groups, onEdit, container = byId('settings')) {
    const inputs = new Map();
    for (const [title, keys] of groups) {
        const group = el('fieldset', {}, el('legend', {}, title));
        const items = el('div', { class: 'lab-controls' });
        for (const key of keys) {
            const { type, options, help, label, min, max, step } = fields[key];
            const id = 'opt-' + key;
            const control = type === 'select' ? el('select', { id },
                options.map(value => el('option', { value }, String(value)))) :
                el('input', { id, type, min, max, step, required: type === 'number',
                    inputmode: type === 'number' ? (step < 1 ? 'decimal' : 'numeric') : null });
            control.setAttribute('aria-describedby', id + '-note');
            const caption = el('label', { for: id }, label);
            if (type === 'checkbox') caption.prepend(control);
            const range = type === 'number' ? ' Range ' + min + ' to ' + max + '.' : '';
            const note = el('p', { id: id + '-note', class: 'lab-muted' }, help + range);
            items.append(el('div', { class: 'setting' }, caption, type === 'checkbox' ? null : control, note));
            inputs.set(key, control);
            control.addEventListener('input', () => {
                control.removeAttribute('aria-invalid');
                onEdit(key);
            });
        }
        group.append(items);
        container.append(group);
    }
    return {
        fill(config) {
            for (const [key, input] of inputs) {
                input.removeAttribute('aria-invalid');
                if (fields[key].type === 'checkbox') input.checked = config[key];
                else input.value = config[key];
            }
        },
        values() {
            const result = {};
            for (const [key, input] of inputs) {
                const field = fields[key];
                if (!input.validity.valid) {
                    throw new RangeError(`Check ${field.label}. Use ${field.min} to ${field.max} in steps of ${field.step}.`);
                }
                result[key] = field.type === 'checkbox' ? input.checked :
                    field.type === 'number' || typeof field.options?.[0] === 'number' ? Number(input.value) : input.value;
            }
            return result;
        }
    };
}

export function showInputError(error) {
    const container = byId('configure');
    container.open = true;
    const status = byId('settings-status');
    status.textContent = error.message;
    byId('pending-settings').textContent = error.message;
    const field = container.querySelector('input:invalid, select:invalid');
    if (!field) return seekResult(status);
    field.setAttribute('aria-invalid', 'true');
    field.focus({ preventScroll: true });
    field.scrollIntoView({ block: 'center', behavior: 'instant' });
    field.reportValidity();
}

// Only the result requested by the visitor should be announced. In particular,
// redrawing a queue cursor cannot speak over the totals for a whole run.
export function readResult(node) {
    const parts = node.children.length ? Array.from(node.children) : [node];
    const message = parts.map(p => p.textContent.trim().replace(/([^.!?])$/, '$1.')).join(' ');
    const region = byId('model-update');
    if (region.textContent !== message) region.textContent = message;
}

export function seekResult(node) {
    const box = node.getBoundingClientRect();
    if (box.top >= 0 && box.bottom <= innerHeight) return;
    const focused = document.activeElement;
    const keyboard = focused?.matches(':focus-visible') && !node.contains(focused);
    node.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    if (keyboard) {
        const position = focused.getBoundingClientRect();
        if (position.top < 0 || position.bottom > innerHeight) {
            if (!node.hasAttribute('tabindex')) node.tabIndex = -1;
            node.focus({ preventScroll: true });
            node.scrollIntoView({ block: 'start', behavior: 'instant' });
        }
    }
}

export function resetDetails() {
    for (const d of document.querySelectorAll('main details')) d.open = false;
}
