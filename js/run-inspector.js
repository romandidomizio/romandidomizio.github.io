import { byId, download, el, table } from './lab-ui.js';

// Only public, structured observations belong in a trace. Keep raw records,
// visitor text and provider messages out of both the viewer and its export.
const identifier = /^[a-z0-9][a-z0-9_.:-]{0,79}$/i;
const safe = s => typeof s === 'string' && identifier.test(s);
export function tracePacket(run, steps) {
    if (!safe(run.id) || !safe(run.lab) || !steps.length || steps.length > 64) throw new TypeError('Invalid run');
    const seen = new Set();
    return {
        schema: 'decision-trace/1', lab: run.lab, runId: run.id, origin: run.origin,
        execution: run.mode, version: run.version ?? 1,
        events: steps.map(s => {
            const parent = s.parent ?? null;
            const sources = s.sources ?? [];
            const status = s.status ?? 'complete';
            if (![s.id, s.reason, s.input, s.output, ...sources].every(safe) ||
                seen.has(s.id) || (parent !== null && !seen.has(parent)) ||
                !['complete', 'review', 'skipped', 'blocked', 'failed', 'cancelled'].includes(status) ||
                (s.ms != null && (!Number.isFinite(s.ms) || s.ms < 0))) {
                throw new TypeError('Invalid step reference or measurement');
            }
            seen.add(s.id);
            return {
                runId: run.id, stepId: s.id, parent, component: s.name,
                execution: s.mode ?? run.mode, inputRef: s.input, outputRef: s.output,
                sourceIds: sources, reasonCode: s.reason, durationMs: s.ms ?? null,
                tokens: s.tokens ?? null, costUsd: s.cost ?? null,
                status, retry: s.retry ?? 0, reviewerAction: s.action ?? null
            };
        })
    };
}

export function inspector(host = byId('inspector')) {
    const diagram = el('div', { class: 'lab-flow', role: 'group', 'aria-label': 'Select a component' });
    const detail = el('div', { class: 'lab-component' });
    const view = el('select', { 'aria-label': 'Filter events' },
        el('option', { value: 'all' }, 'All steps'),
        el('option', { value: 'open' }, 'To review'),
        el('option', { value: 'timed' }, 'Timed steps'));
    const events = el('div');
    const save = el('button', { type: 'button' }, 'Export trace (JSON)');
    const cancel = el('button', { type: 'button', hidden: true }, 'Cancel run');
    const help = el('p', { class: 'lab-muted' });
    const disclosure = el('details', { class: 'lab-inspector' },
        el('summary', {}, 'Inspect the decision path'),
        help, diagram, detail, el('div', { class: 'lab-actions' }, view, save, cancel), events,
        el('p', { class: 'lab-note' }, 'Only individually timed steps have a duration. The export includes reference IDs and recorded decisions. It omits raw records and imported files.'));
    disclosure.hidden = true;
    host.replaceChildren(disclosure);
    let packet, components, selected, onCancel;
    function select(id) {
        selected = id;
        const s = components.find(c => c.id === id);
        for (const button of diagram.children) button.setAttribute('aria-pressed', String(button.dataset.step === id));
        const facts = [
            ['Input', s.inputText ?? s.input], ['Output', s.outputText ?? s.output],
            ['Assumption', s.assumption], ['On failure', s.failure],
            ['Evidence', s.sources?.join(', ') || 'No source required']
        ];
        detail.replaceChildren(el('h3', {}, s.name), el('p', {}, s.description),
            el('dl', {}, facts.flatMap(([term, definition]) => [el('dt', {}, term), el('dd', {}, definition)])));
    }
    function renderEvents() {
        const filtered = packet.events.filter(e => view.value === 'all' ||
            (view.value === 'timed' ? e.durationMs != null : ['review', 'blocked', 'failed'].includes(e.status)));
        if (!filtered.length) {
            events.replaceChildren(el('p', {}, 'No steps match this filter.'));
            return;
        }
        const caption = 'Execution log · ' + packet.runId;
        const rows = filtered.map(e => [e.component, e.inputRef + ' → ' + e.outputRef,
            e.reasonCode.replaceAll('-', ' '), e.status, e.durationMs == null ? '–' : e.durationMs.toFixed(2)]);
        // A phone-sized log needs the reason and outcome together on screen.
        const compact = el('div', { class: 'trace-compact' }, el('p', {}, 'Execution log'), el('code', {}, packet.runId),
            el('ol', {}, rows.map(([step, transfer, reason, status, duration], i) =>
                el('li', { value: packet.events.indexOf(filtered[i]) + 1 }, el('strong', {}, step), el('span', { class: status === 'complete' ? 'lab-ok' : 'lab-warn' }, ' · ' + status),
                    el('p', {}, transfer), el('p', { class: 'lab-muted' }, 'Reason · ' + reason),
                    duration === '–' ? null : el('p', { class: 'lab-muted' }, duration + ' ms')))));
        events.replaceChildren(table(caption, ['Step', 'Input → output', 'Reason', 'Status', 'ms'], rows), compact);
    }
    view.addEventListener('change', renderEvents);
    save.addEventListener('click', () => download(packet.lab + '-trace.json', packet));
    cancel.addEventListener('click', () => onCancel?.());
    function paint() {
        help.textContent = packet.origin + ' · ' + packet.execution + '. Select any step to see its inputs, assumptions and failure behavior.';
        const prev = diagram.contains(document.activeElement) && document.activeElement.dataset.step;
        diagram.replaceChildren(...components.map((s, i) => {
            const button = el('button', { type: 'button', 'data-step': s.id }, el('span', {}, String(i + 1).padStart(2, '0')), s.name);
            button.addEventListener('click', () => select(s.id));
            return button;
        }));
        select(components.some(s => s.id === selected) ? selected : components[0].id);
        if (prev) [...diagram.children].find(b => b.dataset.step === prev)?.focus({ preventScroll: true });
        cancel.hidden = !onCancel;
        renderEvents();
    }
    disclosure.addEventListener('toggle', () => { if (disclosure.open && packet) paint(); });
    return (run, steps, abort) => {
        packet = tracePacket(run, steps);
        disclosure.hidden = false;
        components = steps;
        onCancel = abort;
        if (disclosure.open) paint();
        return packet;
    };
}
