import { overlap } from './telemetry-evaluation.js';
import { challengeDeck } from './rover-review.js';
import { plot } from './telemetry-chart.js';
import { download, el, fmt, table } from './lab-ui.js';

export function mount({ host, data, session }) {
    const rows = session.compare(31);
    let deck, seed, answers;
    const seedInput = el('input', { type: 'number', min: 0, max: 999999, value: 42, required: true, inputmode: 'numeric' });
    const reset = el('button', { type: 'button' }, 'Reset challenge');
    const count = el('h2', { tabindex: -1 });
    const status = el('p', { role: 'status', class: 'lab-note' });
    const controls = el('div', { class: 'lab-actions' });
    const history = el('div');
    const chart = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    chart.setAttribute('role', 'img');
    chart.setAttribute('class', 'signal-chart');
    chart.setAttribute('aria-labelledby', 'blind-description');
    const description = el('p', { id: 'blind-description', class: 'lab-muted' });
    const option = el('div', { class: 'lab-panel' }, count, chart, description,
        el('p', { class: 'lab-muted' }, 'The vertical scale adapts. The horizontal axis is relative to this example.'), controls, status);
    host.replaceChildren(option, el('div', { class: 'lab-actions' }, el('label', {}, 'Seed ', seedInput), reset),
        el('p', {}, 'I mixed ordinary windows, disagreements and flagged windows. Only the signal is shown until you choose. ' +
        'Requesting review defers the case. The labels are inspectable in your browser. Practice results stay separate from the benchmark.'), history);
    let current;
    function draw() {
        if (!current) return;
        const i = current.start / 5;
        plot(chart, description, { values: data.means.slice(i, i + 10), bin: 5 });
    }
    function show(focus = true) {
        const n = answers.length;
        current = deck[n];
        controls.replaceChildren();
        status.hidden = true;
        status.textContent = '';
        history.replaceChildren();
        chart.removeAttribute('hidden');
        description.hidden = false;
        count.textContent = `Case ${n + 1} of ${deck.length} · What’s your call?`;
        draw();
        for (const [key, text] of [['alert','Flag'],['clear','Clear'],['review','Request review']]) {
            const b = el('button', { type: 'button' }, text);
            b.addEventListener('click', () => {
                if (answers.length !== n) return;
                const inside = overlap(current.start);
                const answer = inside ? 'alert' : 'clear';
                const outcome = key === 'review' ? 'Deferred' : key === answer ? 'Matches' : 'Differs';
                answers.push({ start: current.start, choice: key, answer, outcome, route: current.route });
                status.hidden = false;
                status.textContent = `${outcome}. Samples ${fmt(current.start)}–${fmt(current.start + 49)}. ${inside} of 50 fall inside the event. ` +
                    `The forest had ${current.detector.votes} votes at a cutoff of 31. The reviewer chose ${current.reviewer.decision}.`;
                const last = n + 1 === deck.length;
                const next = el('button', { type: 'button' }, last ? 'See practice results' : 'Next case');
                next.addEventListener('click', () => last ? results() : show());
                controls.replaceChildren(next);
                next.focus({ preventScroll: true });
                status.scrollIntoView({ block: 'nearest', behavior: 'instant' });
            });
            controls.append(b);
        }
        if (focus) count.focus();
    }
    function results() {
        current = null;
        const tally = label => answers.filter(x => x.outcome === label).length;
        count.textContent = `${tally('Matches')} matches · ${tally('Differs')} different · ${tally('Deferred')} deferred`;
        status.textContent = 'These six decisions describe a practice run on selected cases from one channel.';
        chart.setAttribute('hidden', '');
        description.hidden = true;
        const save = el('button', { type: 'button' }, 'Export practice run');
        save.addEventListener('click', () => download('practice.json', {
            schema: 'rover-practice/1', seed, source: data.revision, origin: 'Recorded P-10 data',
            mode: 'Local training exercise with human decisions', answers
        }));
        controls.replaceChildren(save, el('p', { class: 'lab-muted' }, 'The file includes the seed, your six decisions and the recorded labels.'));
        history.replaceChildren(table('Your decisions', ['Window', 'Choice', 'Label', 'Result'],
            answers.map(a => [a.start, a.choice, a.answer === 'alert' ? 'Overlaps' : 'Outside', a.outcome])));
        count.focus();
    }
    function begin(focus) {
        if (!seedInput.reportValidity()) return;
        seed = seedInput.valueAsNumber;
        deck = challengeDeck(rows, seed);
        answers = [];
        show(focus);
    }
    reset.addEventListener('click', () => begin(true));
    begin(false);
    const watch = new ResizeObserver(draw);
    watch.observe(chart);
    return () => { watch.disconnect(); host.replaceChildren(); };
}
