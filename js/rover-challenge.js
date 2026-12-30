import { flagTally } from './rover-review.js';
import { overlap } from './telemetry-evaluation.js';
import { plot } from './telemetry-chart.js?v=f7e5fc344aa0';
import { download, el, fmt, keepInView, seedGenerator, table, labStep } from './lab-ui.js';

// Stratify the exercise by route and annotation. Shuffle without replacement
// within each stratum and across the deck. This is never a benchmark.
export function challengeDeck(rows, seed) {
    const rand = seedGenerator(seed);
    function shuffled(input) {
        const items = [...input];
        for (let i = items.length - 1; i; i--) {
            const j = Math.floor(rand() * (i + 1));
            [items[i], items[j]] = [items[j], items[i]];
        }
        return items;
    }
    const groups = [
        rows.filter(r => !overlap(r.start) && r.route === 'clear'),
        rows.filter(r => r.route === 'review'),
        rows.filter(r => overlap(r.start) && r.route === 'alert')
    ];
    if (groups.some(g => g.length < 2)) throw new RangeError('Challenge requires all three strata.');
    return shuffled(groups.flatMap(g => shuffled(g).slice(0, 2)));
}

export function mount({ host, data, session }) {
    const rows = session.compare(31);
    let deck, seed, answers, values;
    const seedInput = el('input', { type: 'number', min: 0, max: 999999, value: 42, required: true, inputmode: 'numeric' });
    const reset = el('button', { type: 'button' }, 'Reset challenge');
    const count = el('h2', { id: 'blind-case', tabindex: -1 });
    const status = el('p', { id: 'blind-answer', class: 'lab-note' });
    const controls = el('div', { class: 'lab-actions' });
    const history = el('div');
    const chart = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    chart.setAttribute('role', 'img');
    chart.setAttribute('class', 'signal-chart');
    chart.setAttribute('aria-labelledby', 'blind-description');
    const description = el('p', { id: 'blind-description', class: 'lab-muted' });
    const readings = el('details', { class: 'lab-scoreboard' });
    const signal = el('div', {}, chart, description,
        el('p', { class: 'lab-muted' }, 'Each example starts at 0. The vertical scale adapts.'), readings);
    const option = el('div', { class: 'lab-panel' }, count, signal, controls, status);
    host.replaceChildren(option, el('div', { class: 'lab-actions' }, el('label', {}, 'Seed ', seedInput), reset),
        el('p', {}, 'I mixed ordinary windows, disagreements and flagged windows. Only the signal is shown until you choose. ' +
        'Requesting review defers the case. The labels are inspectable in your browser. Practice results stay separate from the benchmark.'), history);
    function draw() {
        if (!signal.hidden) plot(chart, description, { values, bin: data.bin });
    }
    function focusHeading() {
        count.focus({ preventScroll: true });
        count.scrollIntoView({ block: 'start', behavior: 'instant' });
    }
    function show(focus = true) {
        const n = answers.length;
        const current = deck[n];
        const first = current.start / data.bin;
        values = data.means.slice(first, first + data.window / data.bin);
        controls.replaceChildren();
        status.textContent = '';
        history.replaceChildren();
        signal.hidden = false;
        count.textContent = `Case ${n + 1} of ${deck.length} · What’s your call?`;
        readings.replaceChildren(el('summary', {}, 'Read the plotted values'),
            table('Normalized means by relative sample range', ['Bin', 'Mean'],
                values.map((v, i) => [`${i * data.bin}–${(i + 1) * data.bin - 1}`, v.toFixed(5)])));
        draw();
        for (const [key, text] of [['alert','Flag'],['clear','Clear'],['review','Request review']]) {
            const b = el('button', { type: 'button' }, text);
            b.addEventListener('click', () => {
                if (answers.length !== n) return;
                const inside = overlap(current.start);
                const answer = inside ? 'alert' : 'clear';
                const outcome = key === 'review' ? 'Deferred' : key === answer ? 'Matches' : 'Differs';
                answers.push({ start: current.start, choice: key, answer, outcome, route: current.route });
                status.textContent = `${outcome}. Samples ${fmt(current.start)}–${fmt(current.start + 49)}. ${inside} of 50 overlap the event. ` +
                    `${flagTally(current.detector.votes)}. Cutoff 31. The reviewer chose ${current.reviewer.decision}.`;
                const last = n + 1 === deck.length;
                labStep(last ? 'result' : 'decision');
                const next = el('button', { type: 'button', 'aria-describedby': status.id }, last ? 'See practice results' : 'Next case');
                next.addEventListener('click', () => last ? results() : show());
                controls.replaceChildren(next);
                status.scrollIntoView({ block: 'nearest', behavior: 'instant' });
                next.focus({ preventScroll: true });
                keepInView(next);
            });
            controls.append(b);
        }
        if (focus) focusHeading();
    }
    function results() {
        const tally = label => answers.filter(x => x.outcome === label).length;
        count.textContent = `${tally('Matches')} matches · ${tally('Differs')} different · ${tally('Deferred')} deferred`;
        status.textContent = 'These six decisions describe a practice run on selected cases from one channel.';
        signal.hidden = true;
        const save = el('button', { type: 'button' }, 'Export practice run');
        save.addEventListener('click', () => download('practice.json', {
            schema: 'rover-practice/1', seed, source: data.revision, origin: 'Recorded P-10 data',
            mode: 'Local training exercise with human decisions', answers
        }));
        controls.replaceChildren(save, el('p', { class: 'lab-muted' }, 'The file includes the seed, your six decisions and the recorded labels.'));
        history.replaceChildren(table('Your decisions', ['Window', 'Choice', 'Label', 'Result'],
            answers.map(a => [a.start, a.choice, a.answer === 'alert' ? 'Overlaps' : 'Outside', a.outcome])));
        focusHeading();
    }
    function begin(focus) {
        if (!seedInput.reportValidity()) return;
        seed = seedInput.valueAsNumber;
        deck = challengeDeck(rows, seed);
        answers = [];
        readings.open = false;
        show(focus);
    }
    reset.addEventListener('click', () => begin(true));
    begin(false);
    const watch = new ResizeObserver(draw);
    watch.observe(chart);
    return () => { watch.disconnect(); host.replaceChildren(); };
}
