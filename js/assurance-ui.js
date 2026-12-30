import { byId, download, el, keepInView, table } from './lab-ui.js';
import { enableLabHeader } from './history.js';
import { copyLink } from './copy.js';
import { artifactLimit, reviewFinding, updateEvidence } from './verification-engine.js';

const words = {
    pass: 'Pass', fail: 'Fail', 'not-applicable': 'Does not apply', missing: 'Missing evidence',
    stale: 'Stale evidence', pending: 'Pending', conflict: 'Conflicting evidence', review: 'Human review'
};
export const findingLabel = status => words[status] || 'Unknown';
export const verdict = f => el('strong', { class: f.status === 'pass' ? 'lab-ok' :
    f.unresolved || f.status === 'fail' ? 'lab-warn' : '' }, findingLabel(f.status));

export function prepare(exampleURL = () => new URL(location.pathname, location.origin).href) {
    enableLabHeader();
    const share = byId('share-example');
    share.hidden = false;
    copyLink(share, exampleURL);
}

export function reviewer(f, action) {
    const buttons = el('div', { class: 'lab-actions', role: 'group', 'aria-label': f.title + ' review' });
    const add = (id, text, disabled) => {
        const button = el('button', { id: id + '-' + f.id, type: 'button', disabled }, text);
        button.addEventListener('click', () => action(id));
        buttons.append(button);
    };
    add('confirm', f.action === 'confirm' ? 'Confirmed' : f.reasonCode === 'inspect-static-findings' ? 'Confirm failure' : 'Confirm finding',
        !f.canConfirm || f.action === 'confirm');
    add('request', f.action === 'request' ? 'Evidence requested' : 'Request evidence', f.action === 'request');
    if (f.action) add('reopen', 'Reopen review');
    return buttons;
}

// Restore an open disclosure and keyboard position when a finding changes.
export function updateRegion(node, items) {
    const active = node.contains(document.activeElement) && document.activeElement;
    const previous = active && (active.id || active.closest('details')?.id);
    const expanded = [...node.querySelectorAll('details[open]')].map(d => d.id);
    node.replaceChildren(...items);
    for (const id of expanded) if (byId(id)) byId(id).open = true;
    if (previous) {
        let next = byId(previous);
        if (!next || next.disabled) {
            const suffix = previous.split('-').slice(1).join('-');
            next = ['reopen', 'confirm', 'request', 'slot']
                .map(id => byId(id + '-' + suffix))
                .find(control => control && node.contains(control) && !control.disabled);
        }
        if (next?.matches('details')) next = next.querySelector('summary');
        next?.focus({ preventScroll: true });
        keepInView(next);
    }
}

export function scanTable(host, scan) {
    if (!scan) {
        host.replaceChildren(el('p', {}, 'No current scan pair. Restore the scan record to compare supplied findings.'));
        return;
    }
    host.replaceChildren(
        el('p', {}, `${scan.analyzer} ${scan.version} · ${scan.rawCount} current rows, ${scan.uniqueCount} unique, ${scan.duplicates} repeated. I match by function and field, so moving a line preserves its identity.`),
        table('Supplied results · Source line numbers', ['Call and field', 'Before', 'After', 'Change'],
            scan.items.map(i => [i.id, i.beforeLine ?? 'Absent', i.afterLine ?? 'Absent', i.change.replaceAll('-', ' ')])),
        el('div', { class: 'lab-actions' }, el('a', { href: scan.beforeUrl }, 'Earlier fixture'),
            el('a', { href: scan.afterUrl }, 'Current fixture'))
    );
}

// Keep the native menu usable at high magnification. The selected record
// also carries its unabridged description, independent of the rule outcome.
function recordChoice(id, option) {
    const labels = {
        verified: { scan: 'Updated', exports: 'No exports' }[id] ?? 'As required',
        repaired: 'Repaired', enabled: 'With review',
        noncompliant: id === 'exports' ? 'No review' : 'Other value',
        unset: 'Unset', pending: 'Pending', stale: 'Stale',
        conflict: 'Conflict', missing: 'Remove'
    };
    return labels[option.value] ?? option.label;
}

export function recordList(a, host, apply, allowReview = true) {
    const entries = a.findings.map((f, i) => {
        const rule = a.rules[i];
        const r = a.records.find(record => record.id === f.refs[0]);
        const select = el('select', { id: 'slot-' + f.id },
            ...r.options.map(o => el('option', { value: o.value, selected: o.value === r.state }, recordChoice(r.id, o))));
        select.addEventListener('change', () => {
            try { apply(() => updateEvidence(a, r.id, select.value)); }
            finally { if (select.isConnected) select.value = r.state; }
        });
        const entry = el('details', { id: 'record-' + r.id, class: 'audit-finding' },
            el('summary', {}, el('span', {}, f.title), verdict(f)),
            el('div', { class: 'audit-evidence' },
                el('div', {},
                    el('p', { class: 'lab-label' }, rule.kind + ' · ' + rule.id),
                    el('p', {}, rule.requirement),
                    el('a', { href: rule.sourceUrl }, rule.source),
                    el('label', { for: select.id }, 'Record · ' + r.name), select,
                    el('p', { class: 'lab-muted' }, `${r.options.find(o => o.value === r.state).label} · ${r.source} · v${r.version} · ${r.present ? r.observed : 'No current record'}`),
                    el('p', { class: 'lab-muted' }, 'Raw → normalized ', el('code', {}, r.raw + ' → ' + r.normalized))),
                el('div', {},
                    el('p', { class: 'lab-label' }, 'Result · revision ' + f.checkedAt),
                    el('p', {}, f.reason), el('p', { class: 'lab-muted' }, f.uncertainty),
                    el('p', {}, f.previousStatus ? findingLabel(f.previousStatus) + ' → ' + findingLabel(f.status) : 'First observation'),
                    el('p', { class: 'lab-muted' }, f.action === 'confirm' ? 'Confirmed by reviewer' :
                        f.action ? 'More evidence requested' : 'No reviewer decision'),
                    r.id === 'scan' && byId('scans') ? el('a', { href: '#scans' }, a.scan ? 'Inspect scan lines' : 'Check scan availability') : null,
                    allowReview ? reviewer(f, action => apply(() => reviewFinding(a, f.id, action))) : null)));
        return entry;
    });
    updateRegion(host, entries);
}

export function files(get, serialize, restore, name) {
    const notice = byId('file-status');
    const read = byId('read-file');
    let generation = 0;
    const invalidate = () => {
        generation++;
        notice.textContent = '';
    };
    byId('save-file').addEventListener('click', () => {
        invalidate();
        try {
            download('nightfall-' + name + '.json', serialize(get()));
            notice.textContent = 'Prepared the demo file locally.';
        } catch (error) { notice.textContent = error.message; }
    });
    read.addEventListener('change', async () => {
        const file = read.files?.[0];
        read.value = '';
        if (!file) return;
        const token = ++generation;
        try {
            if (file.size > artifactLimit) throw new RangeError('The demo file must be 64 KiB or smaller.');
            const text = await file.text();
            if (token !== generation) return;
            restore(text);
            notice.textContent = 'Reopened the validated demo. Check its findings above.';
        } catch (error) {
            if (token === generation) notice.textContent = error.message;
        }
    });
    window.addEventListener('pagehide', invalidate);
    return invalidate;
}
