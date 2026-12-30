import { byId, download, el, keepInView, table, labStep } from './lab-ui.js';
import { followSections, presetHistory } from './history.js';
import { openReport } from './assessment-relay.js';
import { inspector } from './run-inspector.js';
import { createAssessment, updateEvidence, exportAssessment, importAssessment, assessmentTrace } from './verification-engine.js';
import { benchmarkAssessment } from './verification-benchmark.js';
import { files, prepare, recordList, scanTable, verdict, findingLabel } from './assurance-ui.js';

const trace = inspector();
const demo = byId('evidence-demo');
const status = byId('audit-status');
const result = byId('verdict');
const replacePreset = presetHistory(fromURL);
let assessment, comparison, preset;

function fromURL() {
    const requested = new URLSearchParams(location.search).getAll('evidence');
    preset = requested.length === 1 && ['valid', 'missing', 'stale'].includes(requested[0]) ? requested[0] : null;
    render(createAssessment({ evidence: preset ?? 'valid' }));
    if (requested.length && !preset) status.textContent += ' Unknown example. Loaded the default desk.';
}

const invalidateFile = files(() => assessment, exportAssessment, text => {
    const updated = importAssessment(text, assessment);
    if (updated.scenario !== 'archive') throw new Error('Reopen a full five-check assessment from this page.');
    render(updated);
}, 'assessment');

function cancelTiming(message = '') {
    comparison?.abort();
    comparison = null;
    byId('measure').disabled = false;
    byId('cancel').hidden = true;
    byId('timings').replaceChildren();
    byId('measure-status').textContent = message;
}

function apply(update) {
    try {
        const next = update();
        if (next === assessment) return;
        render(next);
        labStep();
    } catch (error) {
        status.textContent = error.message;
        result.textContent = error.message;
    }
}

function render(next) {
    invalidateFile();
    byId('relay-status').textContent = '';
    cancelTiming(comparison ? 'Comparison canceled because the assessment changed.' : '');
    assessment = next;
    const a = assessment;
    const f = a.findings.find(row => row.refs.includes('location'));
    const c = a.counts;
    const state = a.records.find(r => r.id === 'location').state;
    for (const [id, value] of [['drop', 'missing'], ['restore', 'verified'], ['conflict', 'conflict']]) {
        byId(id).setAttribute('aria-disabled', String(value === state));
        byId(id).classList.toggle('hm-btn-primary', id === (state === 'verified' ? 'drop' : 'restore'));
    }
    result.replaceChildren(
        el('p', { class: 'lab-label' }, 'Location requests · ' + f.id),
        el('p', {}, f.previousStatus ? findingLabel(f.previousStatus) + ' → ' : '', verdict(f), '. ' + f.reason),
        el('p', { class: 'lab-muted' }, f.uncertainty));
    const facts = [['Passed', c.pass], ['Failed', c.fail], ['Excluded', c.notApplicable], ['Open', c.unresolved]];
    byId('summary').replaceChildren(...facts.map(([name, value]) => el('p', {}, el('strong', {}, value), name)));
    const change = a.rerun.length === 1 && a.findings.find(item => item.id === a.rerun[0]);
    const label = change ? change.title + ' · ' + findingLabel(change.status) + '. ' : '';
    status.textContent = label + `Revision ${a.revision} · ${a.rerun.length === c.total ? 'Ran all ' + c.total + ' checks.' :
        'Rechecked ' + a.rerun.join(', ') + ' only. Kept ' + (c.total - a.rerun.length) + ' results.'} ${c.confirmed} of ${c.total} confirmed.`;
    recordList(a, byId('findings'), apply);
    scanTable(byId('scan-table'), a.scan);
    trace(...assessmentTrace(a));
    if (demo.contains(document.activeElement)) keepInView(document.activeElement);
}

for (const [id, value] of [['drop', 'missing'], ['restore', 'verified'], ['conflict', 'conflict']]) {
    byId(id).addEventListener('click', () => {
        if (byId(id).getAttribute('aria-disabled') !== 'true') apply(() => updateEvidence(assessment, 'location', value));
    });
}
byId('reset').addEventListener('click', () => {
    replacePreset(location.pathname);
    for (const d of document.querySelectorAll('main details')) d.open = false;
    fromURL();
});

byId('draft-report').addEventListener('click', () => {
    try { openReport(assessment); }
    catch {
        labStep('fallback');
        byId('transfer').open = true;
        byId('relay-status').textContent = 'Tab storage is unavailable. Download the assessment below and open it in the reporting lab.';
    }
});

byId('measure').addEventListener('click', async () => {
    if (comparison) return;
    const owner = comparison = new AbortController();
    const note = byId('measure-status');
    const host = byId('timings');
    const start = assessment;
    byId('measure').disabled = true;
    byId('cancel').hidden = false;
    note.textContent = 'Running both methods and checking each output…';
    host.replaceChildren();
    trace(...assessmentTrace(start), () => byId('cancel').click());
    try {
        const outcome = await benchmarkAssessment(start, { signal: owner.signal });
        if (comparison !== owner || start !== assessment) return;
        const { sequential, parallel, checks, runs, workers, warmup, setupMs, batch } = outcome;
        const quicker = parallel.median < sequential.median ? 'Two workers had a lower median.' :
            parallel.median === sequential.median ? 'Medians matched at this timer resolution.' : 'One thread had a lower median.';
        note.textContent = 'All outputs matched. ' + quicker;
        const number = v => v < 0.01 ? '<0.01' : v.toFixed(2);
        const stats = s => [s.median, s.min, s.max].map(number);
        const save = el('button', { type: 'button' }, 'Download measured samples');
        save.addEventListener('click', () => download('nightfall-timings.json', {
            ...outcome, origin: start.provenance.origin, schema: 'nightfall-timings/1',
            execution: 'Local browser comparison', unit: 'ms per batch', recordedAt: new Date().toISOString()
        }));
        host.replaceChildren(
            table('Milliseconds per batch · This browser', ['Execution', 'Median', 'Min', 'Max'],
                [['One thread', ...stats(sequential)], [workers + ' workers', ...stats(parallel)]]),
            el('p', { class: 'lab-muted' }, `${runs} measured batches per method after ${warmup} warm-ups. Each batch repeats ${checks} checks ${batch} times. Transfers are included. Worker setup took ${number(setupMs)} ms separately. Timer precision varies by browser.`),
            save);
    } catch {
        if (comparison === owner) note.textContent = 'Comparison unavailable. Try again in a browser with worker support. Your findings are still available.';
    } finally {
        if (comparison === owner) {
            comparison = null;
            byId('measure').disabled = false;
            byId('cancel').hidden = true;
            trace(...assessmentTrace(assessment));
        }
    }
});
byId('cancel').addEventListener('click', () => {
    cancelTiming('Comparison canceled.');
    trace(...assessmentTrace(assessment));
    byId('measure').focus();
});
window.addEventListener('pagehide', () => {
    if (comparison) {
        cancelTiming('Comparison canceled.');
        trace(...assessmentTrace(assessment));
    }
});
fromURL();
prepare(() => {
    const url = new URL(location.pathname, location.origin);
    if (preset) url.searchParams.set('evidence', preset);
    return url.href;
});
byId('fallback').hidden = true;
demo.hidden = byId('workbench').hidden = false;
followSections('measurements', 'transfer');
