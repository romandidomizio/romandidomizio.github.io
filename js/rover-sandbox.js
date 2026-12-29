import { download, el, fmt, table, labStep } from './lab-ui.js';
import { plot } from './telemetry-chart.js';
import { reviewURL } from './rover-review.js';

const fixed = v => Number(v.toPrecision(5));

export async function mount({ host, data, state, session, getSignals, current }) {
    const { api, metadata, lib } = await getSignals();
    if (!current()) return;
    let model = api;
    const select = options => el('select', {}, options.map(([value, text]) => el('option', { value }, text)));
    const mode = select([['simulation','Seeded simulation'], ['preset','Recorded P-10 variants']]);
    const windows = select([]);
    const fault = select([['spike','Spike'], ['drift','Drift'], ['noise','Noise'], ['missing','Missing readings']]);
    const level = el('input', { type: 'range', min: 0, max: 10, step: 1, value: 6 });
    const seed = el('input', { type: 'number', min: 0, max: 999999, required: true, value: 42, inputmode: 'numeric' });
    const severity = el('span');
    const status = el('p', { class: 'lab-note', role: 'status' });
    const note = el('p', { class: 'lab-muted' });
    const result = el('div');
    const chart = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    chart.setAttribute('role', 'img');
    chart.setAttribute('class', 'signal-chart');
    chart.setAttribute('aria-labelledby', 'sandbox-description');
    const desc = el('p', { class: 'lab-muted', id: 'sandbox-description' });
    const upload = el('input', { type: 'file', accept: '.npy' });
    const erase = el('button', { type: 'button', hidden: true }, 'Remove local data');
    const sourceStatus = el('p', { role: 'status' });
    const save = el('button', { type: 'button' }, 'Download comparison');
    const reset = el('button', { type: 'button' }, 'Restore original');
    const rerun = el('button', { type: 'button', class: 'hm-btn hm-btn-primary' }, 'Apply fault');
    const body = el('div', { class: 'lab-panel' },
        el('h2', {}, 'Can a spike change the review?'),
        el('p', {}, `Use a copy of a 50-reading window. Both runs use a ${state.votes}-vote cutoff. The study and its scores stay unchanged.`),
        el('div', { class: 'lab-controls' },
            el('label', {}, 'Signal source', mode), el('label', {}, 'Sample window', windows),
            el('label', {}, 'Fault', fault), el('label', {}, severity, level), el('label', {}, 'Seed', seed)),
        el('div', { class: 'lab-actions' }, rerun, reset), status, note,
        chart, desc, result, el('div', { class: 'lab-actions' }, save));
    host.replaceChildren(body,
        el('details', {}, el('summary', {}, 'How I change the signal'),
            el('p', {}, 'The spike moves a seeded reading toward the opposite side of zero by level / 10. Drift ramps toward a change of that size. Noise is uniform within ±level / 20. Simulated edits stay between −1 and 1.'),
            el('p', {}, 'Missing removes a contiguous block as long as the level. I fill it from the preceding reading, or the next available reading for a leading gap. That repair can look ahead. The models see the filled signal.'),
            el('p', {}, 'I calculate 23 features with the original preprocessing and run the same trees and logistic weights. The download contains scores and settings. It omits raw samples.'),
            el('div', { class: 'lab-actions' },
                el('a', { href: 'https://github.com/romandidomizio/romandidomizio.github.io/blob/c106e53850209f45195e044bedd34f79d0e8fc9d/_tools/signal_study.py' }, 'Reproduce the features'),
                el('a', { href: 'https://github.com/romandidomizio/romandidomizio.github.io/blob/c106e53850209f45195e044bedd34f79d0e8fc9d/_tools/signal.test.mjs' }, 'Sandbox tests'),
                el('a', { href: '/curiosity.html' }, 'Read the study'))),
        el('details', {}, el('summary', {}, 'Use the exact study file on this device'),
            el('p', {}, 'Choose the ', el('a', { href: 'https://github.com/romandidomizio/space-autonomy/blob/' + data.revision +
                '/AegisNav-Anomaly-Detection/data/test/P-10.npy' }, 'published P-10 test file'),
            '. Your browser checks the file digest before using its first column. Nothing uploads. Leaving the sandbox clears this copy.'),
            el('div', { class: 'lab-actions' }, el('label', {}, 'P-10.npy ', upload), erase), sourceStatus));
    let comparison, generation = 0, restored = false;
    function bookmarkWindow() {
        // Keep only the sample and cutoff in the URL, independent of the
        // current source, file, seed and edits. Leave the study session alone.
        const url = reviewURL(location.href, { ...state, start: Number(windows.value) });
        if (url !== location.href) {
            try { history.replaceState(null, '', url); } catch { /* Sharing is optional. */ }
        }
    }
    function populate(start) {
        const starts = mode.value === 'preset' ? model.presetStarts : session.starts;
        windows.replaceChildren(...starts.map(i => el('option', { value: i }, `${fmt(i)}–${fmt(i + 49)}`)));
        windows.value = String(starts.includes(start) ? start : 3550);
        if (Number(windows.value) !== start) bookmarkWindow();
    }
    function draw() {
        if (!comparison) return;
        plot(chart, desc, { first: comparison.start, values: comparison.before.filled,
            overlay: comparison.after.filled, bin: comparison.bin, title: 'Original (solid) and modified (dashed)' });
    }
    function compare() {
        const start = Number(windows.value);
        const preset = mode.value === 'preset';
        const intensity = restored ? 0 : preset ? metadata.presetLevel : Number(level.value);
        level.disabled = seed.disabled = preset;
        severity.textContent = 'Level · ' + intensity + ' of 10';
        rerun.textContent = restored ? 'Apply level ' + metadata.presetLevel : 'Apply fault';
        try {
            if (!preset && !seed.validity.valid) throw new Error('Use a whole-number seed from 0 to 999999.');
            const kind = fault.value;
            const pair = preset ? api.preset(start, state.votes, kind) :
                model.simulate(start, state.votes, { kind, seed: seed.valueAsNumber, level: intensity });
            if (preset && restored) {
                pair.after = pair.before;
                pair.level = pair.changed = 0;
                pair.missing = [];
                for (const key in pair.delta) pair.delta[key] = 0;
            }
            comparison = pair;
        } catch {
            status.textContent = 'No result. Check the sample window and seed (whole numbers from 0 to 999999), then try again.';
            save.disabled = true;
            comparison = null;
            note.textContent = '';
            desc.textContent = '';
            chart.replaceChildren();
            result.replaceChildren();
            return;
        }
        const { before, after, changed, missing, source, delta } = comparison;
        save.disabled = false;
        status.textContent = `${before.votes} → ${after.votes} votes · ${before.route} → ${after.route}. ${changed} ${changed === 1 ? 'reading' : 'readings'} changed after filling any gaps.` +
            (missing.length ? ' Missing indices ' + missing.join(', ') + '.' : '');
        note.textContent = {
            simulation: 'Simulated readings preserve the original five-sample means. Their baseline can differ from the study. I recompute features and predictions here.',
            import: 'Verified local P-10 samples. Features and predictions run here on the original and edited copies.',
            preset: 'Recorded variant · Level 6 and seed 42 are fixed when applied. I computed features offline on P-10. Your browser reruns both models. Each point is a five-sample mean.'
        }[source] + ' Solid shows the original and dashed shows the edit. The scale adjusts to fit both.';
        result.replaceChildren(table('Same models and cutoff', ['Measure','Before','After','Change'], [
            ['Forest votes', before.votes, after.votes, delta.votes],
            ['Logistic score', fixed(before.score), fixed(after.score), fixed(delta.score)],
            ['Signal range', fixed(before.features[5].value), fixed(after.features[5].value), fixed(delta.range)],
            ['Route', before.route, after.route, before.route !== after.route ? 'Changed' : 'Same']
        ]), el('details', {}, el('summary', {}, 'Compare the feature vectors'), table('Computed inputs', ['Feature','Before','After'],
            before.features.map((x,i) => [x.name, fixed(x.value), fixed(after.features[i].value)]))));
        draw();
    }
    function run() {
        restored = false;
        if (mode.value === 'preset') level.value = metadata.presetLevel;
        compare();
    }
    function abortVerification() {
        generation++;
        if (sourceStatus.textContent.startsWith('Verifying')) sourceStatus.textContent = 'Verification cancelled.';
    }
    mode.addEventListener('change', () => {
        abortVerification();
        if (mode.value === 'preset') seed.value = metadata.seed;
        populate(Number(windows.value));
        run();
    });
    for (const item of [level, seed, fault, windows]) item.addEventListener('input', run);
    windows.addEventListener('change', bookmarkWindow);
    reset.addEventListener('click', () => {
        abortVerification();
        restored = true;
        level.value = 0;
        if (!seed.validity.valid) seed.value = metadata.seed;
        compare();
    });
    rerun.addEventListener('click', () => {
        if (restored) level.value = metadata.presetLevel;
        run();
        if (comparison) labStep();
    });
    function discard() {
        generation++;
        model = api;
        upload.value = '';
        erase.hidden = true;
        mode.options[0].textContent = 'Seeded simulation';
        sourceStatus.textContent = 'Local copy cleared.';
    }
    erase.addEventListener('click', () => { discard(); run(); });
    function forgetFile() {
        if (!erase.hidden || sourceStatus.textContent.startsWith('Verifying')) {
            discard();
            run();
        }
    }
    window.addEventListener('pagehide', forgetFile);
    upload.addEventListener('change', async () => {
        const file = upload.files[0];
        if (!file) return;
        discard();
        const id = generation;
        sourceStatus.textContent = 'Verifying file locally…';
        run();
        try {
            const samples = await lib.readP10(file);
            if (id !== generation || !current()) return;
            model = lib.createSignalLab(data, metadata, samples);
            mode.options[0].textContent = 'Verified P-10 file';
            mode.value = 'simulation';
            populate(Number(windows.value));
            erase.hidden = false;
            sourceStatus.textContent = 'Verified. This file stays in the current tab.';
            run();
        } catch {
            if (id === generation && current()) sourceStatus.textContent = 'Unable to verify this file. Select the exact P-10 test array over HTTPS or localhost. No file was retained.';
        }
    });
    save.addEventListener('click', () => {
        if (!comparison) return;
        const { source, start, cutoff, kind, level, seed, before, after, delta, bin } = comparison;
        const metrics = r => ({ votes: r.votes, score: r.score, route: r.route });
        download('p10-sandbox.json', { schema: 'sandbox/1', source, revision: data.revision,
            scope: 'Simulated fault · Separate from the original study', execution: 'Browser inference',
            start, cutoff, kind, level, seed, bin, before: metrics(before), after: metrics(after), delta });
    });
    populate(state.start);
    run();
    const watch = new ResizeObserver(draw);
    watch.observe(chart);
    return () => {
        window.removeEventListener('pagehide', forgetFile);
        discard();
        comparison = null;
        watch.disconnect();
        host.replaceChildren();
    };
}
