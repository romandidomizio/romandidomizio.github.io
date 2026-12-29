import { el, fmt, verifiedLoader, dataUnavailable, table } from './lab-ui.js';
import { withDeadline } from './deadline.js';
import { plot } from './telemetry-chart.js?v=f7e5fc344aa0';
import { checkStream } from './rover-protocol.js';
import { inputs } from './research-integrity.js';

// These hashes travel only with the extended evaluation. Both replay and
// signal requests are restricted to the same reviewed research files.
export const loadResearch = verifiedLoader(inputs);

function bars(stream, selected) {
    const axis = el('div', { class: 'rover-lanes', 'aria-hidden': 'true' });
    const lane = (text, spans) => {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 ' + stream.samples + ' 10');
        svg.setAttribute('preserveAspectRatio', 'none');
        for (const [i, j] of spans) {
            const area = document.createElementNS(svg.namespaceURI, 'rect');
            area.setAttribute('x', i);
            area.setAttribute('width', Math.max(1, j - i + 1));
            area.setAttribute('height', 10);
            svg.append(area);
        }
        const pointer = document.createElementNS(svg.namespaceURI, 'path');
        pointer.setAttribute('d', 'M' + selected + ' 0v10');
        pointer.setAttribute('vector-effect', 'non-scaling-stroke');
        svg.append(pointer);
        axis.append(el('span', {}, text), svg);
    };
    lane('Unscored', [[0,48]]);
    lane('Label', stream.intervals.map(i => [i.start,i.end]));
    for (const route of ['alert','review','clear']) lane(route, stream.runs.filter(r => r[2] === route));
    return axis;
}

export function streamPanel(example, results) {
    const details = el('details', {}, el('summary', {}, 'Explore the entire ' + example.channel + ' stream'));
    const body = el('div');
    details.append(body);
    let abort, watch;
    async function load() {
        abort?.abort();
        watch?.disconnect();
        body.replaceChildren(el('p', { role: 'status' }, 'Loading channel…'));
        const controller = new AbortController();
        abort = controller;
        try {
            const name = example.experiment + '-' + example.channel.toLowerCase();
            const s = await withDeadline(signal => loadResearch('/data/research/channels/' + name + '.json', signal), controller.signal);
            if (controller.signal.aborted) return;
            checkStream(s, example, results);
            const chart = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            chart.setAttribute('class', 'signal-chart');
            chart.setAttribute('role', 'img');
            chart.setAttribute('aria-labelledby', 'stream-label');
            const desc = el('p', { id: 'stream-label', class: 'lab-muted' });
            const seek = el('input', { type: 'range', min: 0, max: s.samples - 1, value: example.end });
            const readout = el('p', { role: 'status', class: 'lab-note' });
            const timeline = el('div');
            const steps = el('div', { class: 'lab-actions' });
            function render() {
                const i = Number(seek.value);
                const region = s.intervals.find(v => v.start <= i && i <= v.end);
                const run = s.runs.find(([a,b]) => a <= i && i <= b);
                const bin = Math.min(Math.floor(i / s.bin), s.means.length - 1);
                const flags = s.checks.filter(c => c.flagged.some(([a,b]) => a <= i && i <= b));
                const stop = bin === s.means.length - 1 ? s.samples - 1 : bin * s.bin + 4;
                readout.textContent = `Sample ${fmt(i)} · Mean ${s.means[bin]} over ${fmt(bin * s.bin)}–${fmt(stop)}. ` +
                    (run ? `Full workflow · ${run[2]} · ${flags.length} ${flags.length === 1 ? 'flag' : 'flags'}. ` : 'No score during warm-up. ') +
                    (region ? `Inside a ${region.kind} interval.` : 'Outside marked intervals.');
                seek.setAttribute('aria-valuetext', readout.textContent);
                timeline.replaceChildren(bars(s,i));
            }
            seek.addEventListener('input', render);
            for (const part of s.intervals) {
                const btn = el('button', { type: 'button' }, 'Jump to ' + fmt(part.start));
                btn.addEventListener('click', () => { seek.value = part.start; render(); seek.focus(); });
                steps.append(btn);
            }
            body.replaceChildren(el('p', {}, 'This timeline always shows the full workflow with all checks. The first 49 samples have no prediction. Each marker refers to the end of a trailing window.'),
                el('p', {}, `The plot uses complete five-reading bins and an adaptive vertical scale. The slider also covers the last bin of ${s.lastBin} readings.`),
                chart, desc, timeline, el('label', {}, 'Select a sample', seek), readout, steps,
                el('details', {}, el('summary', {}, 'Read the route intervals'),
                    table('Contiguous runs · inclusive endpoints', ['Start','End','Route'], [[0,48,'Unscored'], ...s.runs])));
            // Plot all complete bins. A longer tail is read from the slider
            // instead of drawing its average at a false sample coordinate.
            const draw = () => {
                const values = s.lastBin === s.bin ? s.means : s.means.slice(0,-1);
                plot(chart, desc, { values, bin: s.bin, title: s.channel + ' complete five-reading bins' });
            };
            render();
            watch = new ResizeObserver(draw);
            watch.observe(chart);
            draw();
        } catch {
            if (controller.signal.aborted) return;
            dataUnavailable();
            const again = el('button', { type: 'button' }, 'Retry channel');
            again.addEventListener('click', load);
            body.replaceChildren(el('p', { role: 'alert' }, 'This channel file is unavailable. The selected case still works.'), again);
        }
    }
    function stop() {
        abort?.abort();
        watch?.disconnect();
        body.replaceChildren();
    }
    details.addEventListener('toggle', () => details.open ? load() : stop());
    return { node: details, stop };
}
