import { createWorkflow } from './telemetry-engine.js';
import { evaluate, event as interval, overlap } from './telemetry-evaluation.js';
import { drawSignal } from './telemetry-chart.js';

const find = id => document.getElementById(id);
const number = value => value.toLocaleString('en-US');
const label = decision => decision === 'alert' ? 'Flag' : 'Clear';
const sampleRange = start => number(start) + ' to ' + number(start + 49);

function tableRow(cells) {
    const row = document.createElement('tr');
    cells.forEach((value, i) => {
        const cell = document.createElement(i ? 'td' : 'th');
        if (!i) cell.scope = 'row';
        cell.textContent = value;
        row.append(cell);
    });
    return row;
}

function paintTable(results, hasChoices) {
    const table = find('lab-results').tBodies[0];
    const counts = (name, stats) => tableRow([name, stats.hits, stats.falseAlerts, stats.misses, stats.pending]);
    table.replaceChildren(counts('One agent', results.solo), counts('Two agents', results.pair));
    if (hasChoices) table.append(counts('With you', results.human));
    const { pendingPositive, pending } = results.pair;
    const outside = pending - pendingPositive;
    const plural = count => count === 1 ? 'window' : 'windows';
    const reviewCount = pending - results.human.pending;
    const impact = hasChoices ?
        `You reviewed ${reviewCount} of ${pending} disagreements.` :
        pendingPositive ? 'Dismissing every disagreement would miss real signals.' :
            'All labeled windows received automatic decisions.';
    find('lab-impact').textContent =
        `The agents sent ${pendingPositive} labeled ${plural(pendingPositive)} and ` +
        `${outside} ${plural(outside)} outside the event for review. ` + impact;
    const { hits, falseAlerts } = results.solo;
    find('cutoff-summary').textContent = `Detector alone · ${hits} of 7 hits · ${falseAlerts} false ${falseAlerts === 1 ? 'alert' : 'alerts'}`;
}

function exportRun(data, threshold, rows, decisions) {
    const report = {
        channel: 'MSL P-10', sourceRevision: data.revision, windowLength: data.window,
        labeledIntervalInclusive: [interval.first, interval.last], voteCutoff: threshold,
        treeCount: data.trees.length, reviewerCutoff: 0.5,
        results: evaluate(rows, decisions),
        windows: rows.map(row => ({
            ...row, labeledSamples: overlap(row.start), humanDecision: decisions.get(row.start) ?? null
        }))
    };
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
    link.download = `curiosity-review-${threshold}-votes.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

function initialize(data) {
    const run = createWorkflow(data);
    const params = new URLSearchParams(location.search);
    const votes = Number(params.get('votes'));
    const picker = find('lab-window');
    const slider = find('lab-cutoff');
    const evidence = find('lab-evidence');
    const chart = find('signal-chart');
    const choices = new Map();
    const startDefault = 4625;
    let threshold = Number.isInteger(votes) && votes > 0 && votes <= 200 ? votes : data.defaultVotes;
    let rows = run(threshold);
    let start = Number(params.get('start'));
    if (!rows.some(row => row.start === start)) start = startDefault;

    for (const row of rows) picker.add(new Option(sampleRange(row.start), String(row.start)));
    const draw = () => drawSignal(chart, find('signal-description'), data, start);

    let chartStart;
    function render(announce = true) {
        const { detector, reviewer, route } = rows.find(row => row.start === start);
        const disputed = route === 'review';
        const verdict = choices.get(start) ?? route;
        const pending = verdict === 'review';
        const inside = overlap(start);
        const correct = (verdict === 'alert') === (inside > 0);
        const results = evaluate(rows, choices);
        const title = find('lab-verdict');
        const answer = find('lab-answer');
        picker.value = String(start);
        slider.value = String(threshold);
        const value = `${threshold} / 200 · ${threshold / 2}%`;
        find('lab-votes').textContent = value;
        slider.setAttribute('aria-valuetext', `${threshold} of 200 votes, ${threshold / 2} percent`);
        for (const b of document.querySelectorAll('[data-start]')) {
            b.setAttribute('aria-pressed', String(Number(b.dataset.start) === start));
        }
        for (const b of document.querySelectorAll('[data-votes]')) {
            b.setAttribute('aria-pressed', String(Number(b.dataset.votes) === threshold));
        }
        find('lab-detect').textContent = label(detector.decision);
        find('lab-detect').dataset.decision = detector.decision;
        find('detector-note').textContent = `${detector.votes} of 200 trees voted to flag. The cutoff is ${threshold}.`;
        find('lab-review').textContent = label(reviewer.decision);
        find('lab-review').dataset.decision = reviewer.decision;
        const score = reviewer.score < .001 ? 'below 0.1%' : reviewer.score > .999 ? 'above 99.9%' :
            (reviewer.score * 100).toFixed(1) + '%';
        find('reviewer-note').textContent = `Logistic regression scored this window ${score}. Its cutoff is 50%.`;
        title.textContent = pending ? 'Your call' : disputed ? 'Your decision' :
            route === 'alert' ? 'Automatic alert' : 'Automatically cleared';
        find('lab-explain').textContent = pending ? 'The agents disagree. Would you flag this window?' :
            disputed ? 'The agents disagreed. You can change your call.' :
            'The agents agree, so this window skips human review.';
        evidence.hidden = !disputed;
        if (disputed) {
            const items = reviewer.examples.map(item =>
                tableRow([number(item.start), item.distance.toFixed(2), item.label ? 'Anomaly' : 'Normal']));
            evidence.querySelector('tbody').replaceChildren(...items);
        }
        find('lab-choice').hidden = !disputed;
        for (const button of document.querySelectorAll('[data-choice]')) {
            button.setAttribute('aria-pressed', String(button.dataset.choice === verdict));
        }
        answer.hidden = pending;
        answer.dataset.match = String(correct);
        answer.textContent = pending ? '' : (correct ? 'Matches the label. ' : 'Differs from the label. ') +
            (inside ? `${inside} of 50 readings fall inside the recorded event.` : 'All 50 readings fall outside the recorded event.');
        const next = find('next-review');
        const remaining = results.human.pending;
        next.textContent = remaining ? `Next disagreement (${remaining} pending) →` : 'All disagreements reviewed';
        next.disabled = !remaining || (remaining === 1 && pending);
        if (remaining === 1 && pending) next.textContent = 'Last pending window';
        paintTable(results, choices.size > 0);
        if (choices.size) find('cutoff-summary').textContent = 'Changing the cutoff starts a new review.';
        if (chartStart !== start) {
            draw();
            chartStart = start;
        }
        if (announce) {
            find('lab-announcement').textContent =
                `Samples ${sampleRange(start)}. Detector: ${label(detector.decision)}. Reviewer: ${label(reviewer.decision)}. ` +
                `${title.textContent}. ${answer.textContent} ${remaining} pending.`;
        }
    }

    // Share the reproducible inputs only. Judgments stay in this tab.
    let linkTimer;
    function updateLink() {
        clearTimeout(linkTimer);
        const url = new URL(location.href);
        url.search = '';
        if (start !== startDefault) url.searchParams.set('start', start);
        if (threshold !== data.defaultVotes) url.searchParams.set('votes', threshold);
        if (url.href === location.href) return;
        try {
            history.replaceState(null, '', url);
        } catch {
            // A browser may restrict History API calls. Reviewing still works.
        }
    }
    function choose(startIndex) {
        start = startIndex;
        evidence.open = false;
        render();
        updateLink();
    }
    function changeThreshold(value) {
        if (value === threshold) return;
        threshold = value;
        choices.clear();
        rows = run(threshold);
        evidence.open = false;
        render();
    }
    picker.addEventListener('change', () => choose(Number(picker.value)));
    for (const button of document.querySelectorAll('[data-start]')) {
        button.addEventListener('click', () => choose(Number(button.dataset.start)));
    }
    slider.addEventListener('input', () => changeThreshold(Number(slider.value)));
    // WebKit rate-limits URL changes when an arrow key is held down.
    slider.addEventListener('change', () => {
        clearTimeout(linkTimer);
        linkTimer = setTimeout(updateLink, 200);
    });
    for (const button of document.querySelectorAll('[data-votes]')) {
        button.addEventListener('click', () => {
            changeThreshold(Number(button.dataset.votes));
            updateLink();
        });
    }
    for (const button of document.querySelectorAll('[data-choice]')) {
        button.addEventListener('click', () => {
            choices.set(start, button.dataset.choice);
            render();
        });
    }
    find('next-review').addEventListener('click', () => {
        const unreviewed = rows.filter(r => r.route === 'review' && !choices.has(r.start));
        const next = unreviewed.find(r => r.start > start) ?? unreviewed[0];
        if (!next) return;
        choose(next.start);
        picker.focus({ preventScroll: true });
        find('lab').scrollIntoView({ block: 'start' });
    });
    find('lab-reset').addEventListener('click', () => {
        choices.clear();
        changeThreshold(data.defaultVotes);
        choose(startDefault);
    });
    find('lab-export').addEventListener('click', () => exportRun(data, threshold, rows, choices));
    find('lab').hidden = false;
    find('lab-fallback').hidden = true;
    render(false);
    new ResizeObserver(draw).observe(chart);
    const tables = new ResizeObserver(entries => {
        for (const { target } of entries) {
            const wrapper = target.parentElement;
            if (wrapper.scrollWidth > wrapper.clientWidth) wrapper.tabIndex = 0;
            else wrapper.removeAttribute('tabindex');
        }
    });
    for (const table of document.querySelectorAll('.lab-scroll table')) tables.observe(table);
}

async function startLab() {
    try {
        const response = await fetch('/data/curiosity.json');
        if (!response.ok) throw new Error('Model request failed');
        initialize(await response.json());
    } catch {
        find('lab').hidden = true;
        find('lab-fallback').classList.add('unavailable');
        find('lab-fallback').hidden = false;
        find('lab-status').textContent = 'The model could not load. Reload this page to try again or read the method below.';
    }
}
startLab();
