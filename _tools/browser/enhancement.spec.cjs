const { test, expect } = require('./site.cjs');

// Hold the page module across a real paint. Measure movement from enhancement
// alone, after the initial fonts have settled. This is a local regression
// check, separate from any visitor's field experience.
const cases = [
    ['telemetry', '#lab-fallback', '#lab-window'],
    ['verification', '#fallback', '#drop'],
    ['report', '#fallback', '#pending'],
    ['inference', '#no-inference', '#routes'],
    ['memory', '#fallback', '#visibility'],
    ['simulation', '#fallback', '#play'],
    ['capacity', '#default-budget', '#quick'],
    ['operations', '#fallback', '#advance'],
    ['playground', '#price-note', '#price'],
    ['portfolio', '.packet-index', '#selection'],
    ['ask', '#search-note', '#message']
];

async function delayed(page, delays, [slug, fallback, target]) {
    const ready = Promise.withResolvers();
    delays.set('/js/' + slug + '.js', ready.promise);
    const title = page.locator('main h1');
    let before;
    try {
        await page.goto('/' + slug + '.html', { waitUntil: 'commit' });
        await expect(page.locator(fallback)).toBeVisible();
        await page.evaluate(async () => {
            // WebKit can defer fonts.ready until the paused module finishes.
            await Promise.all(Array.from(document.fonts, face => face.load()));
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            window.labShift = 0;
            if (!PerformanceObserver.supportedEntryTypes.includes('layout-shift')) return;
            window.watcher = new PerformanceObserver(list => {
                for (const e of list.getEntries()) if (!e.hadRecentInput) window.labShift += e.value;
            });
            window.watcher.observe({ type: 'layout-shift' });
        });
        before = await title.boundingBox();
    } finally { ready.resolve(); }
    await expect(page.locator(target)).toBeVisible();
    await expect(page.locator(fallback)).toBeHidden();
    await page.waitForLoadState();
    const shift = await page.evaluate(async () => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        if (!window.watcher) return null;
        for (const e of window.watcher.takeRecords()) if (!e.hadRecentInput) window.labShift += e.value;
        window.watcher.disconnect();
        return window.labShift;
    });
    const after = await title.boundingBox();
    expect(Math.abs(after.y - before.y), 'The question moved').toBeLessThanOrEqual(1);
    if (shift !== null) expect(shift, 'Late layout movement').toBeLessThanOrEqual(0.1);
}

for (const [width, height] of [[390, 844], [1024, 1366]]) {
    test('delayed modules keep headings and reading positions stable at ' + width, async ({ page, delays }) => {
        test.setTimeout(60_000);
        await page.setViewportSize({ width, height });
        for (const row of cases) await test.step(row[0], () => delayed(page, delays, row));
    });
}

test('a missing script keeps a readable case with a working shortcut', async ({ page, disconnect }) => {
    for (const [slug, note, anchor] of [
        ['verification', '#fallback', '#case'], ['ask', '#search-note', '#direct'],
        ['portfolio', '.packet-index', '#sheet-hackcu'], ['memory', '#fallback', '#case']
    ]) {
        disconnect.add('/js/' + slug + '.js');
        await page.goto('/' + slug + '.html');
        await expect(page.locator(note)).not.toHaveAttribute('data-reserve');
        await page.locator(note + ' a[href="' + anchor + '"]').click();
        await expect(page.locator(anchor)).toBeInViewport();
        await expect(page.locator(anchor + ' h2').first()).toBeVisible();
    }
});
