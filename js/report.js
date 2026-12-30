import { byId, el, keepInView, loadJSON, labStep, startTask, dataUnavailable } from './lab-ui.js';
import { withDeadline } from './deadline.js';
import { inspector } from './run-inspector.js';
import { updateEvidence, importAssessment, reviewFinding } from './verification-engine.js';
import { createReport, importReport, exportReport, reviseReport, signReport,
    reportTrace, draftRequest, applyDraft, wordingSource } from './report-engine.js';
import { followSections } from './history.js';
import { prepare, files, recordList, scanTable, reviewer, updateRegion, verdict } from './assurance-ui.js';
import { takeAssessment } from './assessment-relay.js';
import { liveClient, hasService, disclosure } from './assistant-client.js';

const trace = inspector();
const client = liveClient();
const discovery = liveClient();
const twoCheckTask = byId('task').textContent;
let report, provider, pending, generation = 0;
const notice = byId('open-notice');

function interrupt(message = '') {
    generation++;
    client.cancel();
    pending = false;
    byId('cancel-draft').hidden = true;
    byId('redraft').disabled = false;
    byId('provider-result').textContent = message;
}

function renderDiff(r) {
    const diff = r.diff;
    byId('show-diff').hidden = byId('changes-panel').hidden = !diff;
    if (!diff) {
        byId('diff').replaceChildren();
        return;
    }
    const fact = r.assessment.records.find(rec => rec.id === diff.source);
    const source = fact ? fact.name + ' · v' + fact.version :
        diff.source === 'signoff' ? 'Reviewer signoff' : diff.source === 'draft' ? 'Statement selection' : diff.source;
    const same = r.sections.filter(s => !diff.rows.some(row => row.id === s.id));
    const block = diff.rows.map(row => {
        const state = row.approved ? 'Approved' : row.wasApproved ? 'Reopened' : 'Review required';
        return el('section', { class: 'revision-pair' }, el('h3', {}, row.title + ' · ' + state),
            row.before === row.after ? el('p', { class: 'lab-muted' }, 'Text unchanged. Approval updated.') :
                el('div', { class: 'review-text' },
                    el('div', {}, el('p', { class: 'lab-label' }, 'Before'), el('p', {}, row.before)),
                    el('div', {}, el('p', { class: 'lab-label' }, 'After'), el('p', {}, row.after))));
    });
    byId('diff').replaceChildren(
        el('p', { class: 'lab-label' }, `Revision ${diff.from} → ${diff.to} · ${source}`),
        ...block, same.length ? el('p', { class: 'lab-note' }, 'Unchanged · ' + same.map(s =>
            s.title + (s.approved ? ' (still approved)' : ' (still open)')).join(', ')) : document.createDocumentFragment());
}

function source(record, number) {
    const link = el('a', { href: '#record-' + record.id }, `[${number}] ${record.name} v${record.version}`);
    link.addEventListener('click', event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        const target = byId('record-' + record.id);
        if (link.hash !== location.hash) {
            try { history.pushState(null, '', link.hash); } catch { /* The citation still works in memory. */ }
        }
        target.open = true;
        target.querySelector('summary').focus({ preventScroll: true });
        target.scrollIntoView({ block: 'start', behavior: 'instant' });
    });
    return link;
}

function displayClaim(item, r) {
    const a = r.assessment;
    const finding = a.findings.find(f => f.id === item.id);
    const refs = el('div', { class: 'report-refs' });
    for (const id of item.claim.refs) {
        const i = a.records.findIndex(rec => rec.id === id);
        refs.append(source(a.records[i], i + 1));
    }
    const wrap = el('section', { class: 'audit-section', id: 'claim-' + item.id },
        el('h3', {}, item.title, ' · ', verdict(item)),
        el('p', {}, item.claim.text), refs,
        el('p', { class: 'lab-muted' }, item.approved ? 'Approved in this report' :
            finding?.action === 'confirm' ? 'Confirmed · Awaiting signoff' : 'Awaiting review'));
    if (finding) {
        if (finding.refs.includes('scan')) wrap.append(el('a', { href: '#scans' }, a.scan ? 'Review both scan snapshots' : 'Check scan availability'));
        wrap.append(reviewer(finding, action => {
            change(() => reviseReport(r, reviewFinding(a, finding.id, action)));
        }));
    }
    return wrap;
}

function setButton(id, available, primary) {
    const node = byId(id);
    node.setAttribute('aria-disabled', String(!available));
    node.classList.toggle('hm-btn-primary', primary);
}
function render(r) {
    interrupt(pending ? 'Drafting canceled. The current report is unchanged by that request.' : '');
    invalidateFile();
    report = r;
    const a = r.assessment;
    const c = a.counts;
    const small = a.scenario === 'brief';
    const locationRecord = a.records.find(x => x.id === 'location');
    const signed = r.status === 'final';
    const unchanged = r.sections.find(x => x.id === 'DTBC-0011').approved;
    const blocked = r.status === 'blocked';
    const status = signed ? 'Signed' : blocked ? 'Signoff blocked' : r.canSign ? 'Ready for signoff' : 'Draft';
    const changed = !signed && !r.canSign && unchanged;
    const note = signed ? 'Try marking the location record pending. Which approval should survive?' :
        changed ? 'The password section is still approved. Recheck only the changed evidence and the totals.' :
        blocked ? 'Resolve the open evidence before signing this report.' :
        r.canSign ? 'All findings are confirmed. Review the totals, then sign.' :
        'Check each sentence against its record before confirming.';
    const incomplete = a.findings.filter(f => f.action !== 'confirm');
    byId('origin').textContent = 'Nightfall · ' + (small ? 'Two checks' : 'Five checks');
    byId('task').textContent = !small ? 'This draft uses your verification results. Inspect open findings and reconcile the scan before signing.' :
        blocked ? 'This draft needs more evidence. Inspect the open findings and correct the record before signing.' :
        twoCheckTask;
    const quick = small && !blocked && !r.canSign && !signed;
    // The full cited sentence stays in the draft. Use a fixed count format
    // here so confirming one more finding never adds a line at large type.
    const totals = small && !blocked && !c.notApplicable ?
        el('p', {}, c.pass + ' passed, ' + c.fail + ' failed.', el('br'), c.confirmed + ' of ' + c.total + ' findings confirmed.') :
        el('p', {}, r.summary.claim.text);
    byId('headline').replaceChildren(el('p', { class: 'lab-label' },
        el('span', {}, small && r.canSign ? 'Ready' : status), ' ', el('span', {}, 'Revision ' + r.revision)),
        totals, ...(small && !blocked ? [] : [el('p', { class: 'lab-muted' }, note)]));
    // Announce one decision even when several paragraphs change together.
    byId('report-update').textContent = `${status}. Revision ${r.revision}. ${c.unresolved} of ${c.total} unresolved. ${note}`;
    byId('check-all').textContent = !incomplete.length ? 'Confirmed' :
        incomplete.length === 1 ? 'Confirm one' : 'Confirm both';
    if (incomplete.length === 1) byId('check-all').setAttribute('aria-label', 'Confirm one finding, ' + incomplete[0].title);
    else byId('check-all').removeAttribute('aria-label');
    byId('check-all').hidden = !small;
    byId('review-go').hidden = small || r.canSign || signed;
    // Keep both checks and the next tap target in place through signoff.
    byId('suggested').replaceChildren(...(small ? a.findings.map(s => {
        const rule = a.rules.find(x => x.id === s.id);
        const record = a.records.find(x => x.id === s.refs[0]);
        const review = s.action === 'confirm' ? 'Confirmed' : s.unresolved ? 'On hold' : 'To review';
        return el('p', { class: 'lab-muted' },
            el('span', { class: 'report-check' },
                el('span', {}, el('strong', {}, s.title + ' · '), verdict(s)),
                el('span', { class: 'report-review' }, review)),
            el('span', {}, s.unresolved ? s.reason : rule.requirement.split('. ').at(-1) + ' Observed ' + record.normalized + '.'));
    }) : []));
    setButton('check-all', quick, quick);
    setButton('sign', r.canSign, r.canSign);
    byId('sign').textContent = signed ? 'Signed' : 'Sign report';
    setButton('pending', locationRecord.state !== 'pending', signed);
    setButton('restore', locationRecord.state !== 'verified', locationRecord.state !== 'verified');
    renderDiff(r);
    byId('verification').textContent = `${r.verification.claims} statements and ${r.verification.citations} record links checked against evidence revision ${a.evidenceRevision}. ` +
        wordingSource(r).note;
    byId('summary').replaceChildren(displayClaim(r.summary, r));
    updateRegion(byId('sections'), r.sections.map(s => displayClaim(s, r)));
    byId('issue-list').replaceChildren(...(r.issues.length ? r.issues : [signed ? 'All sections signed.' :
        'All findings confirmed. Sign the report to finish.']).map(text => el('li', {}, text)));
    recordList(a, byId('findings'), update => change(() => reviseReport(r, update())), false);
    byId('scans').hidden = !a.records.some(record => record.id === 'scan');
    scanTable(byId('scan-table'), a.scan);
    trace(...reportTrace(r));
    if (byId('report-demo').contains(document.activeElement)) keepInView(document.activeElement);
}
function change(make, reset = false) {
    try {
        const next = make();
        notice.textContent = '';
        if (next !== report) {
            render(next);
            if (!reset) labStep(next.status === 'final' ? 'result' : 'decision');
        }
    } catch (error) { notice.textContent = error.message; }
}

const invalidateFile = files(() => report, exportReport, text => {
    let next;
    try { next = importAssessment(text, report.assessment); }
    catch {
        const restored = importReport(text, report);
        render(restored);
        return;
    }
    if (next.runId === report.runId && next.revision <= report.assessment.revision) {
        throw new Error('This assessment is already included. Reset to start a separate draft.');
    }
    render(createReport(next));
    notice.textContent = 'Started a report from the assessment file.';
}, 'report');

function action(id, make) {
    byId(id).addEventListener('click', () => {
        if (byId(id).getAttribute('aria-disabled') !== 'true') change(make, id === 'reset');
    });
}
action('check-all', () => {
    let current = report;
    if (current.scenario !== 'brief' || current.status !== 'draft') return current;
    for (const f of current.assessment.findings) {
        if (f.action !== 'confirm') current = reviseReport(current, reviewFinding(current.assessment, f.id, 'confirm'));
    }
    return current;
});
action('sign', () => signReport(report));
action('pending', () => reviseReport(report, updateEvidence(report.assessment, 'location', 'pending')));
action('restore', () => reviseReport(report, updateEvidence(report.assessment, 'location', 'verified')));
action('reset', () => {
    for (const d of document.querySelectorAll('main details')) d.open = false;
    return createReport();
});

async function configureDrafting() {
    if (!hasService) return;
    try {
        const corpus = await withDeadline(signal => loadJSON('/data/evidence.json', signal));
        provider = await discovery.prepare(corpus.version);
        if (!provider) return;
        if (provider.fixture) byId('redraft').textContent = 'Send verified statements to provider fixture';
        byId('provider').textContent = disclosure(provider) +
            ' Sending shares only the fictional statements, variants, references and revision. The provider may reorder them or select wording. You must sign a revised draft again.';
        byId('draft-tools').hidden = false;
    } catch { dataUnavailable(); }
}
byId('redraft').addEventListener('click', async () => {
    if (pending || !provider) return;
    pending = true;
    const finish = startTask();
    const ticket = ++generation;
    const start = report;
    byId('redraft').disabled = true;
    byId('cancel-draft').hidden = false;
    byId('provider-result').textContent = 'Requesting wording for the verified statements…';
    trace(...reportTrace(start), () => byId('cancel-draft').click());
    try {
        const source = provider.fixture ? 'fixture' : 'service';
        const result = await client.submit(provider, 'report', draftRequest(start),
            choices => applyDraft(start, choices, source));
        if (ticket !== generation || report !== start) return;
        render(result);
        byId('provider-result').textContent = 'Draft rechecked. Review the wording and sign again.';
    } catch {
        if (ticket !== generation) return;
        finish('fallback');
        interrupt('No verified draft returned. You can still review the current report or retry.');
        trace(...reportTrace(report));
    }
});
byId('cancel-draft').addEventListener('click', () => {
    interrupt('Drafting canceled. The provider may have received the request.');
    trace(...reportTrace(report));
    byId('redraft').focus();
});
window.addEventListener('pagehide', () => {
    discovery.cancel();
    interrupt();
    trace(...reportTrace(report));
});

try {
    const transferred = takeAssessment();
    if (transferred) notice.textContent = 'Drafted from your verification run in this tab.';
    render(transferred ? createReport(transferred) : createReport());
} catch {
    render(createReport());
    notice.textContent = 'No current transfer. Open the original assessment file below or try the two-check example.';
}
prepare();
byId('fallback').hidden = true;
byId('report-demo').hidden = byId('workbench').hidden = false;
configureDrafting();
followSections('transfer', 'issues', 'live', ...report.assessment.records.map(r => 'record-' + r.id));
