// A point sits in the middle of its bin. The highlight covers the full
// extent of a window. In blind mode even the accessible axis is relative.
const svg = (tag, attrs, text) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    if (text !== undefined) node.textContent = text;
    return node;
};

export function plot(chart, description, { values, bin = 1, first = 0, selected = 0,
    bins = values.length, overlay, title = 'Normalized signal' }) {
    const width = chart.clientWidth;
    const height = chart.clientHeight;
    if (!width || !height) return;
    const all = overlay ? [...values, ...overlay] : values;
    const low = Math.min(...all);
    const high = Math.max(...all);
    const span = Math.max(0.002, high - low);
    const center = (high + low) / 2;
    const digits = span < 0.02 ? 4 : span < 0.2 ? 3 : 2;
    const left = digits === 4 ? 61 : 51;
    const right = width - 8;
    const top = 10;
    const bottom = height - 28;
    const x = n => left + n / values.length * (right - left);
    const y = value => top + (0.5 - (value - center) / (span * 1.2)) * (bottom - top);
    const part = document.createDocumentFragment();
    const add = (name, attrs, value) => part.append(svg(name, attrs, value));

    for (const position of [0.5, 0, -0.5]) {
        const value = center + position * span;
        const level = y(value);
        add('line', { x1: left, x2: right, y1: level, y2: level, class: 'signal-grid' });
        add('text', { x: left - 8, y: level + 4, 'text-anchor': 'end' }, value.toFixed(digits));
    }
    if (bins !== values.length) {
        add('rect', { x: x(selected), y: top, width: x(bins) - left, height: bottom - top, class: 'signal-range' });
        for (const boundary of [selected, selected + bins]) {
            add('line', { x1: x(boundary), x2: x(boundary), y1: top, y2: bottom, class: 'signal-boundary' });
        }
    }
    const points = v => v.map((value, i) => [x(i + 0.5), y(value)]);
    add('polyline', { points: points(values).join(' '), class: 'signal-line' });
    if (overlay) add('polyline', { points: points(overlay).join(' '), class: 'signal-overlay' });
    if (bin > 1 && bins <= 25) for (const [cx, cy] of points(values).slice(selected, selected + bins)) {
        add('circle', { cx, cy, r: width < 360 ? 2.1 : 2.6, class: 'signal-point' });
    }
    const ticks = [[0, 'start'], [values.length, 'end']];
    if (width > 210) ticks.push([Math.floor(values.length / 2), 'middle']);
    for (const [index, anchor] of ticks) {
        const sample = first + index * bin - Number(index === values.length);
        add('text', { x: x(index), y: height - 5, 'text-anchor': anchor }, sample.toLocaleString('en-US'));
    }
    chart.replaceChildren(part);
    const range = a => Math.min(...a).toFixed(digits) + ' to ' + Math.max(...a).toFixed(digits);
    const focus = values.slice(selected, selected + bins);
    const start = first + selected * bin;
    description.textContent = title + ' by sample index. ' + (bin === 1 ? 'Individual readings' : bin + '-reading means') +
        ' from ' + start + ' through ' + (start + bins * bin - 1) + ' range from ' + range(focus) +
        '. First ' + focus[0].toFixed(digits) + ', last ' + focus.at(-1).toFixed(digits) +
        '.' + (overlay ? ' After the change, the range is ' + range(overlay) + '.' : '');
}

export function drawSignal(chart, description, data, start, samples) {
    const bin = samples ? 1 : data.bin;
    const series = samples || data.means;
    const count = 250 / bin;
    const offset = Math.max(0, Math.min(series.length - count, (start - 100) / bin));
    plot(chart, description, { values: series.slice(offset, offset + count), bin, first: offset * bin,
        selected: start / bin - offset, bins: data.window / bin, title: 'Normalized P-10 signal' });
}

// Show gaps explicitly. Every mark is one held-out start, never interpolated.
export function drawTimeline(chart, state) {
    if (!chart.clientWidth) return;
    const width = chart.clientWidth, height = chart.clientHeight;
    const x = i => 4 + i / 6099 * (width - 8);
    const y = v => 6 + (1 - v / 200) * (height - 28);
    const part = document.createDocumentFragment();
    const line = (x1, y1, x2, y2, cls) => part.append(svg('line', { x1, y1, x2, y2, class: cls }));
    line(0, y(state.votes), width, y(state.votes), 'signal-boundary');
    for (const r of state.rows) {
        const cx = x(r.start);
        part.append(svg('circle', { cx, cy: y(r.detector.votes), r: 2.3, class: 'timeline-' + r.route }));
    }
    line(x(state.start), 0, x(state.start), y(0) + 5, 'signal-cursor');
    part.append(svg('circle', { cx: x(state.start), cy: y(state.row.detector.votes), r: 5, class: 'signal-point' }));
    for (const [sample, anchor] of [[0, 'start'], [3050, 'middle'], [6099, 'end']]) {
        part.append(svg('text', { x: x(sample), y: height - 4, 'text-anchor': anchor }, sample.toLocaleString('en-US')));
    }
    chart.replaceChildren(part);
}
