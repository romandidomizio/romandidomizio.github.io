import { incident, summarize } from './rover-packet.js';
import { overlap } from './telemetry-evaluation.js';
import { drawSignal, drawTimeline } from './telemetry-chart.js?v=f7e5fc344aa0';
import { flagTally, reviewSession, compareVote, initial, parseReview, reviewURL } from './rover-review.js';
import { byId as get, download, el, fmt, keepInView, loadJSON, rate, tableRow, table, labStep, dataUnavailable } from './lab-ui.js';
import { enableLabHeader } from './history.js';
import { copyLink } from './copy.js';
import { withDeadline } from './deadline.js';
import { originalTrace } from './rover-trace.js';
import { inspector } from './run-inspector.js';

const label = d => ({ alert: 'Flag', clear: 'Clear', review: 'Review' })[d];
const range = i => fmt(i) + ' to ' + fmt(i + 49);
const pressed = (button, active) => button.setAttribute('aria-pressed', String(active));

function paintTable({ results, choices, rows }) {
    const positives = results.solo.hits + results.solo.misses;
    const negatives = rows.length - positives;
    const variants = [results.solo, results.pair];
    if (choices.size) variants.push(results.human);
    const table = get('lab-results');
    // Keep the results side by side even when the screen is narrow.
    table.tHead.replaceChildren(tableRow(['Result', 'Forest', 'Pair', 'With you'].slice(0, variants.length + 1), true));
    const count = (name, read) => tableRow([name, ...variants.map(read)]);
    table.tBodies[0].replaceChildren(
        count('Hits', s => s.hits),
        count('False alerts', s => s.falseAlerts),
        count('Correct clears', s => negatives - s.falseAlerts - (s.pending - s.pendingPositive)),
        count('Misses', s => s.misses),
        count('Pending', s => s.pending));
    const { pendingPositive, pending } = results.pair;
    get('lab-impact').textContent =
        `The models referred ${pending} windows to a person, including ${pendingPositive} that overlap the event. ` +
        `You resolved ${pending - results.human.pending} of ${pending}.`;
    const { hits, falseAlerts } = results.solo;
    const flags = hits + falseAlerts;
    get('cutoff-summary').textContent = `Forest alone · Precision ${flags ? hits + '/' + flags + ' (' + rate(hits / flags) + ')' : 'undefined without flags'}. ` +
        `Recall ${hits}/${positives} windows (${rate(hits / positives)}) from one interval.`;
}

function comparison(session) {
    const pair = [116, 117].map(value => compareVote(session.compare(value), 4635));
    const count = (name, read) => [name, ...pair.map(read)];
    get('vote-comparison').replaceChildren(table('Route at 4,635 and totals across all 243 windows',
        ['Cutoff', '116', '117'], [
            count('Votes to flag', r => r.votes),
            count('Route', r => label(r.route)),
            count('Hits', r => r.hits),
            count('Misses', r => r.misses),
            count('Pending', r => r.pending)
        ]));
}

function guide({ start, votes, row, choices }) {
    if (start === 4635 && votes === 116) return [
        'Now raise the cutoff by one', 'A tie counts as a flag. The reviewer wants to clear this signal. Will you still get a vote?',
        'Raise to 117', { votes: 117 }
    ];
    if (start === 4635 && votes === 117) return [
        'One vote removes the review',
        'At 116 a person reviews the window. At 117 both models clear it and miss the label. The training set includes the same event. What would change if the model had never seen this event?',
        'See held-out results', { mode: 'extended' }
    ];
    if (start === 4635) return [
        'How much can a single vote matter?',
        row.route === 'review' ?
            `${flagTally(row.detector.votes)} this window. Inspect the distances to the nearest training examples, then try a cutoff of 116.` :
            'Set the cutoff to 116 to bring back human review and inspect the three nearest training examples.',
        'Set cutoff to 116', { votes: 116 }
    ];
    if (start === 3550 && votes === initial.votes && !choices.has(start)) return [
        'One minute in the reviewer’s seat', 'Flag or clear the window before you see its recorded label. Or skip ahead to a closer call.',
        'Skip to 4,635', { start: 4635, votes: 31 }
    ];
    return ['Next, inspect a disputed signal', 'Look closely at the three training examples. How far away is the closest one?',
        'Review 4,635', { start: 4635, votes: 31 }];
}

function decision(state, referenceDistance) {
    const { votes, start, row, choices, results } = state;
    const { detector, reviewer, route } = row;
    const disputed = route === 'review';
    const verdict = choices.get(start) ?? route;
    const pending = verdict === 'review';
    const inside = overlap(start);
    const correct = (verdict === 'alert') === (inside > 0);
    const title = get('lab-verdict'), answer = get('lab-answer');
    for (const [id, model] of [['lab-detect', detector], ['lab-review', reviewer]]) {
        get(id).textContent = label(model.decision);
        get(id).dataset.decision = model.decision;
    }
    get('detector-note').textContent = `${detector.votes} of 200 voted to flag · Cutoff ${votes}`;
    const score = reviewer.score;
    const display = score < 0.001 ? 'below 0.001' : score > 0.999 ? 'above 0.999' : score.toFixed(3);
    get('reviewer-note').textContent = `Score ${display} · Cutoff 0.5`;
    get('model-summary').textContent = `Samples ${range(start)}. Forest ${label(detector.decision)}, ` +
        `${flagTally(detector.votes)}. Cutoff ${votes}. Reviewer ${label(reviewer.decision)}, score ${display} at cutoff 0.5.`;
    const automaticError = !disputed && !correct;
    title.classList.toggle('lab-warn', automaticError);
    title.textContent = pending ? 'Your call' : disputed ? 'Your decision' :
        automaticError ? (inside ? 'Cleared in error' : 'False alert') :
        route === 'alert' ? 'Automatic alert' : 'Automatically cleared';
    const missed = automaticError && inside && detector.votes > 0;
    get('restore-review').hidden = !missed;
    get('lab-explain').textContent = pending ? 'The models disagree. What would you do?' :
        disputed ? 'The models disagreed. You can change your call.' :
        missed ? `Both models missed the label. At a cutoff of ${detector.votes}, they disagree.` :
        'The models agree, so this window skips human review.';
    get('contributions').querySelector('summary').textContent = disputed ?
        'Why did the models disagree?' : 'Why did the models agree?';
    const evidence = get('lab-evidence');
    evidence.hidden = !disputed;
    if (disputed) {
        evidence.querySelector('tbody').replaceChildren(...reviewer.examples.map(n =>
            tableRow([fmt(n.start), n.distance.toFixed(3), n.label ? 'Anomaly' : 'Normal'])));
        const d = reviewer.examples[0].distance;
        get('distance-note').textContent = (start === 3550 ? 'The nearest distance here is ' + d.toFixed(3) + '.' :
            `Compare ${d.toFixed(3)} here with ${referenceDistance.toFixed(3)} at 3,550.`) +
            ' The nearest example can still be far away. Its label never decides the case.';
    }
    get('lab-choice').hidden = !disputed;
    for (const b of document.querySelectorAll('[data-choice]')) pressed(b, b.dataset.choice === verdict);
    answer.hidden = pending;
    answer.removeAttribute('data-match');
    answer.textContent = '';
    if (!pending) {
        answer.dataset.match = String(correct);
        answer.textContent = (correct ? 'Matches the label. ' : 'Differs from the label. ') +
            (inside ? `${inside} of 50 readings overlap the recorded event.` : 'All 50 readings fall outside the recorded event.') +
            (disputed ? ` Your call adds one ${inside ? correct ? 'hit' : 'miss' : correct ? 'correct clear' : 'false alert'}. ${results.human.pending} more to review.` : '');
    }
    const next = get('next-review');
    const remaining = results.human.pending;
    next.textContent = remaining ? `Next disagreement (${remaining} pending) →` : 'No pending reviews';
    next.disabled = !remaining || (remaining === 1 && pending);
    if (remaining === 1 && pending) next.textContent = 'Last pending window';
    const [heading, copy, action] = guide(state);
    get('guide-title').textContent = heading;
    get('guide-text').textContent = copy;
    get('guide-next').textContent = action;
}

function initialize() {
    const picker = get('lab-window'), slider = get('lab-cutoff'), evidence = get('lab-evidence');
    const inspect = inspector();
    const chart = get('signal-chart');
    const observeSize = typeof ResizeObserver !== 'undefined';
    // Recorded replays never need the coursework model.
    let data, session, referenceDistance;
    let state = parseReview(location.search, []);
    let search = location.search;
    let view, cleanup, playback, addressTimer, signals, importID = 0;
    const modules = {
        challenge: () => import('./rover-challenge.js'),
        sandbox: () => import('./rover-sandbox.js'),
        extended: () => import('./rover-extended.js')
    };
    const getSignals = async library => {
        if (!signals) {
            const [lib, metadata] = await withDeadline(signal => Promise.all([
                library ?? import('./signal-lab.js'), loadJSON('/data/signal.json', signal)
            ]), view.signal);
            signals = { metadata, api: lib.createSignalLab(data, metadata) };
        }
        return signals;
    };
    function startStudy(source, study, mode) {
        const reference = study.compare(initial.votes).find(r => r.start === initial.start);
        referenceDistance = reference.reviewer.examples[0].distance;
        comparison(study);
        data = source;
        session = study;
        state = study.select({ mode });
        const format = new Intl.NumberFormat('en-US').format;
        picker.replaceChildren(...study.starts.map(i => new Option(format(i) + '–' + format(i + 49), String(i))));
    }
    function draw() {
        if (!session || state.mode !== 'original') return;
        drawSignal(chart, get('signal-description'), data, state.start);
        if (get('playback').open) drawTimeline(get('vote-timeline'), state);
    }
    function timeline() {
        // Controls can receive a key before the queued toggle event.
        const { index, start, row, rows, votes } = state;
        get('seek').value = String(index);
        get('seek').setAttribute('aria-valuetext', `Window ${index + 1}, starts at ${start}`);
        get('timeline-label').textContent = `Window ${index + 1} of ${rows.length} · Samples ${range(start)} · ${row.detector.votes} votes at cutoff ${votes} · ${label(row.route)}.`;
        if ((!index && document.activeElement === get('step-back')) ||
            (index === rows.length - 1 && document.activeElement === get('step-forward'))) {
            get('seek').focus();
        }
        get('step-back').disabled = index === 0;
        get('step-forward').disabled = index === rows.length - 1;
        if (!get('playback').open) return;
        const values = data.means.slice(start / 5, start / 5 + 10);
        get('sample-values').replaceChildren(table('Selected sample means', ['Inclusive indices', 'Normalized mean'],
            values.map((v, i) => [fmt(start + i * 5) + '–' + fmt(start + i * 5 + 4), v.toFixed(6)])));
        if (!playback && get('playback').contains(document.activeElement)) keepInView(document.activeElement);
    }
    async function explain() {
        const id = ++importID;
        if (!session || state.mode !== 'original' || !get('contributions').open) return;
        const parent = get('explanation');
        try {
            const [ui, signal] = await Promise.all([withDeadline(() => import('./rover-explain.js'), view.signal), getSignals()]);
            if (id === importID) ui.explain(parent, signal, state);
        } catch {
            if (id !== importID) return;
            dataUnavailable();
            parent.textContent = 'Could not load feature details. Close and reopen to try again.';
        }
    }
    function render(announce = true) {
        const { votes, start, row } = state;
        picker.value = String(start);
        slider.value = String(votes);
        const cutoff = `${votes} / 200 · ${votes / 2}%`;
        if (get('lab-votes').textContent !== cutoff) get('lab-votes').textContent = cutoff;
        slider.setAttribute('aria-valuetext', `${votes} of 200 votes`);
        for (const b of document.querySelectorAll('[data-start]')) pressed(b, Number(b.dataset.start) === start);
        for (const b of document.querySelectorAll('[data-votes]')) pressed(b, Number(b.dataset.votes) === votes);
        decision(state, referenceDistance);
        paintTable(state);
        timeline();
        // The first size notification draws both charts before paint, after
        // layout. Reading dimensions earlier forces an extra layout pass.
        if (!observeSize || chart.childElementCount) draw();
        explain();
        inspect(...originalTrace(state, row.reviewer.examples ?? []), playback ? pause : undefined);
        if (announce) announceSelection();
    }
    function announceSelection() {
        get('lab-announcement').textContent = get('model-summary').textContent + ' ' +
            `${get('lab-verdict').textContent}. ${get('lab-answer').textContent}`;
    }
    function writeHistory(push, url = reviewURL(location.href, state)) {
        clearTimeout(addressTimer);
        if (url === location.href) return;
        try {
            history[push ? 'pushState' : 'replaceState'](null, '', url);
            search = location.search;
        } catch { /* Optional on restricted browsers. */ }
    }
    function pause() {
        const active = playback != null;
        clearInterval(playback);
        playback = null;
        get('play').textContent = 'Play';
        if (active) {
            announceSelection();
            inspect(...originalTrace(state, state.row.reviewer.examples ?? []));
        }
    }
    async function modeView() {
        const { mode } = state;
        view?.abort();
        view = new AbortController();
        const { signal } = view;
        ++importID;
        get('lab-announcement').textContent = '';
        cleanup?.();
        cleanup = null;
        for (const a of document.querySelectorAll('[data-mode]')) {
            const active = a.dataset.mode === mode;
            if (active) a.setAttribute('aria-current', 'page');
            else a.removeAttribute('aria-current');
            get(a.dataset.mode).hidden = !active;
        }
        get('method').hidden = mode !== 'original';
        document.querySelector('.lab-intro h1').textContent = {
            original: 'Would you clear this alert?', challenge: 'Blind challenge',
            extended: 'Can the model generalize?', sandbox: 'What changes the vote?'
        }[mode];
        document.querySelector('.lab-intro .lab-muted').textContent = {
            original: 'Two models I trained on recorded NASA telemetry run in your browser.',
            challenge: 'Recorded NASA telemetry · A learning exercise with hidden labels.',
            extended: 'Mars Science Laboratory · Recorded evaluations · Dec 2026.',
            sandbox: 'P-10 experiments · Simulated faults and local model inference.'
        }[mode];
        if (!session && mode !== 'extended') {
            get('lab').hidden = true;
            get('lab-fallback').hidden = false;
            get('lab-fallback').classList.remove('unavailable');
            const status = get('lab-status');
            status.replaceChildren('Loading the P-10 models… ',
                el('a', { href: '/telemetry.html?mode=extended' }, 'Explore the independent recorded evaluation'), '.');
            try {
                const source = await withDeadline(request => loadJSON('/data/curiosity.json', request), signal);
                if (signal.aborted) return;
                const study = reviewSession(source, search);
                // A history change during the yield can supersede this load.
                if (globalThis.scheduler?.yield) await scheduler.yield();
                if (signal.aborted) return;
                startStudy(source, study, mode);
            } catch {
                if (!signal.aborted) modelUnavailable(status);
                return;
            }
        }
        get('lab').hidden = false;
        get('lab-fallback').hidden = true;
        if (mode === 'original') return render(false);
        const host = get(mode);
        host.replaceChildren(el('p', { role: 'status' }, 'Loading the experiment…'));
        let loaded = false;
        try {
            const module = await withDeadline(modules[mode], signal);
            loaded = true;
            if (signal.aborted) return;
            const stop = await module.mount({ host, data, state, session, getSignals, signal, writeHistory });
            if (!signal.aborted) cleanup = stop;
            else stop?.();
        } catch {
            if (signal.aborted) return;
            dataUnavailable();
            // Only a failed import needs a new document. Data can retry in place.
            const retry = el('button', { type: 'button' }, loaded ? 'Retry' : 'Reload lab');
            retry.addEventListener('click', loaded ? modeView : () => location.reload());
            host.replaceChildren(el('p', { role: 'alert' }, 'The experiment could not load. Check your connection and try again.'), retry);
        }
    }
    function go(next, { reset = false, push = true, fromHistory = false, focus = false, playing = false } = {}) {
        if (!playing) pause();
        const previous = state;
        state = session ? session.select(next, reset) : { ...initial, mode: next.mode };
        if (state.start !== previous.start || state.votes !== previous.votes || reset) evidence.open = false;
        if (!fromHistory) {
            if (push) writeHistory(true);
            else {
                clearTimeout(addressTimer);
                addressTimer = setTimeout(() => writeHistory(false), 180);
            }
        }
        if (!session || previous.mode !== state.mode || state.mode !== 'original') modeView();
        else render(!playing && !focus);
        if (focus) {
            // Move to the outcome. The heading describes the same result we
            // announce separately for in-place changes.
            get('lab-announcement').textContent = '';
            const target = state.mode === 'original' ? get('lab-verdict') : get('main');
            if (next.start === 4635 && state.votes <= 116) evidence.open = true;
            target.focus({ preventScroll: true });
            (state.mode === 'original' ? get('decision') : target).scrollIntoView({ block: 'start', behavior: 'instant' });
            if (state.mode === 'original' && ['lab-choice', 'lab-answer'].some(id =>
                get(id).getBoundingClientRect().bottom > innerHeight - 4)) {
                target.scrollIntoView({ block: 'start', behavior: 'instant' });
            }
        }
    }
    for (const a of document.querySelectorAll('[data-mode]')) {
        a.addEventListener('click', event => {
            if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button) return;
            event.preventDefault();
            if (a.dataset.mode !== state.mode) go({ mode: a.dataset.mode });
        });
    }
    window.addEventListener('popstate', () => {
        // Skip links and their history entries only change the fragment.
        if (search === location.search) return;
        search = location.search;
        clearTimeout(addressTimer);
        const next = parseReview(search, session?.starts ?? []);
        if (['extended','challenge'].includes(next.mode)) go({ mode: next.mode }, { fromHistory: true });
        else go(next, { fromHistory: true });
    });
    function compareVotes(next, options) {
        const before = state.votes;
        go(next, options);
        if (next.votes !== undefined && state.votes !== before) {
            labStep(state.start === 4635 && before === 116 && state.votes === 117 ? 'result' : 'decision');
        }
    }
    get('restore-review').addEventListener('click', () => compareVotes({ votes: state.row.detector.votes }, { focus: true }));
    get('guide-next').addEventListener('click', () => compareVotes(guide(state)[3], { focus: true }));
    picker.addEventListener('change', () => go({ start: Number(picker.value) }));
    for (const b of document.querySelectorAll('[data-start]')) {
        b.addEventListener('click', () => go({ start: Number(b.dataset.start) }, { focus: true }));
    }
    slider.addEventListener('input', () => compareVotes({ votes: Number(slider.value) }, { push: false }));
    for (const b of document.querySelectorAll('[data-votes]')) {
        b.addEventListener('click', () => compareVotes({ votes: Number(b.dataset.votes) }, { focus: true }));
    }
    for (const b of document.querySelectorAll('[data-choice]')) {
        b.addEventListener('click', () => {
            pause();
            state = session.decide(b.dataset.choice);
            render(false);
            get('lab-announcement').textContent = get('lab-answer').textContent;
            labStep();
            get('lab-answer').scrollIntoView({ block: 'nearest', behavior: 'instant' });
            keepInView(b);
        });
    }
    get('next-review').addEventListener('click', () => {
        const unreviewed = state.rows.filter(r => r.route === 'review' && !state.choices.has(r.start));
        const next = unreviewed.find(r => r.start > state.start) ?? unreviewed[0];
        if (next) go({ start: next.start }, { focus: true });
    });
    get('lab-reset').addEventListener('click', () => {
        for (const d of get('original').querySelectorAll('details')) d.open = false;
        get('speed').value = '1';
        go(initial, { reset: true });
    });
    get('lab-export').addEventListener('click', () => {
        pause();
        download('curiosity-review-' + state.votes + '-votes.json', session.export());
    });
    get('lab-incident').addEventListener('click', () => {
        pause();
        download('p10-incident.json', summarize(incident(data, state), data));
    });
    copyLink(get('copy-state'), () => reviewURL(location.href, state));
    get('contributions').addEventListener('toggle', explain);
    get('playback').addEventListener('toggle', () => {
        // A restored disclosure can toggle before the original study loads.
        if (!session || state.mode !== 'original') return;
        if (!get('playback').open) return pause();
        timeline();
        drawTimeline(get('vote-timeline'), state);
    });
    function seek(index, playing = false) {
        if (index < 0 || index >= session.starts.length) return pause();
        go({ start: session.starts[index] }, { playing, push: false });
        if (index === session.starts.length - 1) pause();
    }
    get('seek').addEventListener('input', e => seek(Number(e.target.value)));
    get('step-forward').addEventListener('click', () => seek(state.index + 1));
    get('step-back').addEventListener('click', () => seek(state.index - 1));
    get('rewind').addEventListener('click', () => seek(0));
    function play() {
        pause();
        if (state.index === session.starts.length - 1) seek(0);
        get('lab-announcement').textContent = '';
        get('play').textContent = 'Pause';
        playback = setInterval(() => seek(state.index + 1, true), 1000 / Number(get('speed').value));
    }
    // A table or decision under keyboard inspection must not be replaced
    // by the next frame. Keep the playback controls themselves usable.
    document.addEventListener('focusin', event => {
        if (playback && (!get('playback').contains(event.target) || get('sample-values').contains(event.target))) pause();
    });
    get('play').addEventListener('click', () => playback ? pause() : play());
    get('speed').addEventListener('change', () => { if (playback) play(); });
    for (const dir of ['next', 'prev']) {
        get(dir + '-alert').addEventListener('click', () => {
            const rows = state.rows.filter(r => r.route !== 'clear');
            const r = dir === 'next' ? rows.find(r => r.start > state.start) ?? rows[0] :
                rows.findLast(r => r.start < state.start) ?? rows.at(-1);
            if (r) go({ start: r.start });
        });
    }
    document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
    window.addEventListener('pagehide', pause);
    modeView();
    if (observeSize) new ResizeObserver(draw).observe(chart);
}

function modelUnavailable(status) {
    dataUnavailable();
    get('lab-fallback').classList.add('unavailable');
    const retry = el('button', { type: 'button' }, 'Reload lab');
    retry.addEventListener('click', () => location.reload());
    status.firstChild.data = 'The model could not load. Check your connection. ';
    status.append(' ', retry);
}

enableLabHeader();
if (get('original')) initialize();
else get('lab-status').firstChild.data = 'Refresh for the new lab or ';
