// Each plotted point represents five successive readings, centered in
// its bin. The highlight includes the full extent of the selected bins.
const svg = (tag, attrs, text) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    if (text !== undefined) node.textContent = text;
    return node;
};

export function drawSignal(chart, description, data, start) {
    const width = chart.clientWidth;
    const height = chart.clientHeight;
    if (!width || !height) return;
    const count = 50;
    const offset = Math.max(0, Math.min(data.means.length - count, start / data.bin - 20));
    const values = data.means.slice(offset, offset + count);
    const selected = start / data.bin - offset;
    const bins = data.window / data.bin;
    const low = Math.min(...values);
    const high = Math.max(...values);
    const span = Math.max(0.002, high - low);
    const center = (high + low) / 2;
    const digits = span < 0.02 ? 4 : span < 0.2 ? 3 : 2;
    const left = digits === 4 ? 57 : 48;
    const right = width - 6;
    const top = 13;
    const bottom = height - 27;
    const x = n => left + n / count * (right - left);
    const y = value => top + (0.5 - (value - center) / (span * 1.2)) * (bottom - top);
    const part = document.createDocumentFragment();
    const add = (name, attrs, value) => part.append(svg(name, attrs, value));

    for (const position of [0.5, 0, -0.5]) {
        const value = center + position * span;
        const level = y(value);
        add('line', { x1: left, x2: right, y1: level, y2: level, class: 'signal-grid' });
        add('text', { x: left - 8, y: level + 4, 'text-anchor': 'end' }, value.toFixed(digits));
    }
    add('rect', { x: x(selected), y: top, width: x(bins) - left, height: bottom - top, class: 'signal-range' });
    for (const boundary of [selected, selected + bins]) {
        add('line', { x1: x(boundary), x2: x(boundary), y1: top, y2: bottom, class: 'signal-boundary' });
    }
    const points = values.map((value, i) => [x(i + 0.5), y(value)]);
    add('polyline', { points: points.join(' '), class: 'signal-line' });
    for (const [cx, cy] of points.slice(selected, selected + bins)) {
        add('circle', { cx, cy, r: width < 360 ? 2.1 : 2.6, class: 'signal-point' });
    }
    for (const [index, anchor] of [[0, 'start'], [count / 2, 'middle'], [count, 'end']]) {
        const sample = (offset + index) * data.bin - Number(index === count);
        add('text', { x: x(index), y: height - 5, 'text-anchor': anchor }, sample.toLocaleString('en-US'));
    }
    chart.replaceChildren(part);
    const focus = values.slice(selected, selected + bins);
    description.textContent = 'Normalized P-10 signal by sample index. Five-reading averages in the selected ' +
        `window, ${start} to ${start + data.window - 1}, range from ${Math.min(...focus).toFixed(digits)} ` +
        `to ${Math.max(...focus).toFixed(digits)}. The first is ${focus[0].toFixed(digits)} and the last is ` +
        `${focus.at(-1).toFixed(digits)}.`;
}
