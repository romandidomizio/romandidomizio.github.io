const { measure } = require('./payload.cjs');
const { test, expect, pages } = require('./site.cjs');
const { writeFileSync } = require('node:fs');

const ready = {
    '/pruning.html': '#reverse', '/ask.html': '#message', '/capacity.html': '#quick', '/portfolio.html': '#selection',
    '/telemetry.html': '#signal-chart polyline.signal-line', '/verification.html': '#evidence-demo', '/report.html': '#report-demo',
    '/operations.html': '#console', '/memory.html': '#workbench', '/inference.html': '#workbench',
    '/simulation.html': '#play', '/playground.html': '#price-demo', '/labs.html': '#lab-filters:visible, #topic-picker:visible'
};

async function layout(page) {
    await page.evaluate(() => document.fonts.ready);
    await expect(page.locator('main h1')).toBeVisible();
    const issues = await page.evaluate(() => {
        const bad = [];
        if (document.documentElement.scrollWidth > innerWidth) bad.push('Horizontal page overflow');
        if (getComputedStyle(document.documentElement).scrollBehavior !== 'auto') bad.push('Motion preference ignored');
        const visible = [...document.querySelectorAll('header a, main h1, main h2, main button, main summary, main select, main input, main textarea')]
            .filter(node => node.offsetWidth && node.offsetHeight && !node.closest('[hidden]'));
        for (const node of visible) {
            const rect = node.getBoundingClientRect();
            if ((rect.left < -1 || rect.right > innerWidth + 1) && !node.closest('.lab-scroll, [role=region]')) {
                bad.push('Offscreen ' + (node.id || node.outerHTML.slice(0, 65)));
            }
            if (node.id === 'lab-window') {
                const css = getComputedStyle(node);
                // The narrow layout paints a chevron 1.4rem into the field.
                // A clipped sample endpoint changes the meaning of the chart.
                if (css.appearance === 'none' && css.backgroundImage !== 'none') {
                    const ctx = document.createElement('canvas').getContext('2d');
                    ctx.font = css.fontSize + ' ' + css.fontFamily;
                    const label = Math.max(...Array.from(node.options, option => ctx.measureText(option.label).width));
                    if (Array.from(node.options).some(option => {
                        const first = Number(option.value).toLocaleString('en-US');
                        const last = (Number(option.value) + 49).toLocaleString('en-US');
                        return option.label !== first + '–' + last || option.hasAttribute('aria-label');
                    })) bad.push('Inconsistent visible and accessible window endpoints');
                    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
                    const reserved = Math.max(parseFloat(css.paddingRight), 1.5 * rem);
                    if (label + parseFloat(css.paddingLeft) + reserved > node.clientWidth + 1) {
                        bad.push('Sample range clipped or overlapping the dropdown arrow');
                    }
                }
            }
        }
        return bad;
    });
    expect(issues).toEqual([]);
}

async function audit(page) {
    const result = await page.evaluate(async () => {
        const checks = await axe.run(document, {
            runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] },
            resultTypes: ['violations', 'incomplete']
        });
        return {
            passed: checks.passes.length,
            incomplete: checks.incomplete.map(v => ({ rule: v.id, targets: v.nodes.map(n => n.target) })),
            violations: checks.violations.map(v => ({
                rule: v.id, nodes: v.nodes.map(n => ({ target: n.target, issue: n.failureSummary }))
            }))
        };
    });
    writeFileSync(test.info().outputPath('axe.json'), JSON.stringify(result, null, 2));
    expect(result.passed).toBeGreaterThan(0);
    expect(result.violations).toEqual([]);
}

for (const [width, colorScheme] of [[390, 'dark'], [1440, 'light']]) {
    test.describe(width + 'px ' + colorScheme, () => {
        test.use({ viewport: { width, height: 844 }, colorScheme });
        for (const url of pages) {
            test('reflow and accessibility ' + url, async ({ page, browserName }) => {
                const check = browserName === 'chromium' ? measure(page, url) : null;
                await page.addInitScript({ path: require.resolve('axe-core/axe.min.js') });
                expect((await page.goto(url)).status()).toBe(200);
                if (ready[url]) await expect(page.locator(ready[url])).toBeVisible();
                await layout(page);
                await audit(page);
                if (check) await check();
            });
        }
    });
}

test('confirming keeps both findings visible and the original signoff tap signs the draft', async ({ page }) => {
    await page.goto('/report.html');
    const confirm = page.locator('#check-all');
    const sign = page.locator('#sign');
    const findings = page.locator('#suggested p');
    const evidenceLines = findings.locator(':scope > span:last-child');
    const reviews = findings.locator('.report-review');
    await expect(confirm).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    for (const width of [320, 360, 375, 390, 430, 768, 1280]) {
        await page.setViewportSize({ width, height: 844 });
        await sign.scrollIntoViewIfNeeded();
        const box = await sign.boundingBox();
        const evidence = await evidenceLines.allTextContents();
        expect(evidence).toHaveLength(2);
        await confirm.click();
        await expect(sign).toBeEnabled();
        await expect(evidenceLines).toHaveText(evidence);
        await expect(reviews).toHaveText(['Confirmed', 'Confirmed']);
        expect(await sign.boundingBox(), width + 'px').toEqual(box);
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        await expect(page.locator('#headline')).toContainText('Signed');
        await expect(evidenceLines).toHaveText(evidence);
        await expect(reviews).toHaveText(['Confirmed', 'Confirmed']);
        // When only one claim reopens, the old bottom edge must still sign.
        await page.locator('#pending').press('Enter');
        await expect(reviews).toHaveText(['On hold', 'Confirmed']);
        await page.locator('#restore').press('Enter');
        await expect(reviews).toHaveText(['To review', 'Confirmed']);
        await sign.evaluate(el => el.scrollIntoView({ block: 'center' }));
        const restored = await sign.boundingBox();
        await confirm.click();
        await expect(reviews).toHaveText(['Confirmed', 'Confirmed']);
        expect(await sign.boundingBox(), 'restored at ' + width + 'px').toEqual(restored);
        await page.mouse.click(restored.x + 9, restored.y + restored.height - 5);
        await expect(page.locator('#headline')).toContainText('Signed');
        await page.locator('#reset').press('Enter');
    }
});

test('the trace keeps readable evidence and status when resizing and filtering', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.addInitScript({ path: require.resolve('axe-core/axe.min.js') });
    await page.goto('/report.html');
    const trace = page.locator('#inspector');
    await trace.locator('summary').click();
    const list = trace.getByRole('list');
    const table = trace.getByRole('table');
    await expect(list.getByRole('listitem')).toHaveCount(5);
    await expect(list).toContainText('Evidence selection · complete');
    await expect(table).toHaveCount(0);
    await trace.getByLabel('Filter events').selectOption('open');
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await expect(list).toContainText('Signoff · review');
    await page.locator('#pending').click();
    await expect(list).toContainText('Signoff · blocked');
    await expect(list.getByRole('listitem')).toHaveAttribute('value', '5');
    await layout(page);
    await audit(page);
    await page.setViewportSize({ width: 1024, height: 768 });
    await expect(list).toHaveCount(0);
    await expect(table.getByRole('row')).toHaveCount(2);
    await expect(table).toContainText('blocked');
    await trace.getByLabel('Filter events').selectOption('timed');
    await expect(trace).toContainText('No steps match this filter.');
    await expect(table).toHaveCount(0);
});

// Check what a visitor can see and hit, independent of font rasterization.
// Small text differences should not mask a real overlap or a lost action.
test('portrait, heading, introduction and primary actions do not collide on resize', async ({ page }) => {
    await page.goto('/');
    for (const [width, height] of [[320, 480], [360, 568], [320, 844], [390, 844], [768, 1024], [844, 390], [1024, 768], [1440, 900]]) {
        await test.step(width + 'px', async () => {
            await page.setViewportSize({ width, height });
            await layout(page);
            await expect(page.locator('.hm-portrait')).toBeVisible();
            await page.locator('.hm-portrait').evaluate(img => img.decode());
            const collisions = await page.evaluate(() => {
                const nodes = [...document.querySelectorAll(
                    '.myname, .menu-toggle, .hm-portrait, h1, .hm-lead, .hm-hero-cta a, .hm-shortcuts a'
                )].filter(el => el.offsetWidth);
                const bad = [];
                for (const [i, element] of nodes.entries()) {
                    const rect = element.getBoundingClientRect();
                    for (const prev of nodes.slice(0, i)) {
                        const other = prev.getBoundingClientRect();
                        if (rect.left < other.right && rect.right > other.left && rect.top < other.bottom && rect.bottom > other.top) {
                            bad.push([element.className, prev.className]);
                        }
                    }
                }
                return bad;
            });
            expect(collisions).toEqual([]);
            if (height >= 480) {
                await expect(page.locator('.hm-lead')).toBeInViewport({ ratio: 0.99 });
                await expect(page.locator('.hm-hero-cta a')).toHaveText([/Work experience/, 'See my projects']);
                for (const link of await page.locator('.hm-hero-cta a').all()) {
                    expect((await link.boundingBox()).height).toBeGreaterThanOrEqual(44);
                }
                await expect(page.locator('.hm-hero .hm-resume')).toBeInViewport({ ratio: 0.99 });
                await expect(page.locator('.hm-hero .hm-btn-primary')).toBeInViewport({ ratio: 0.99 });
            }
        });
    }
});

const settings = {
    labs: ['/operations.html', '/verification.html', '/report.html', '/pruning.html',
        '/simulation.html', '/capacity.html', '/inference.html'],
    rover: ['/telemetry.html?mode=extended', '/telemetry.html?mode=extended&case=published-p-10-4684',
        '/telemetry.html?mode=sandbox']
};

for (const [area, routes] of Object.entries(settings)) {
    test('expanded settings leave room for every menu choice in ' + area, async ({ page }) => {
        for (const url of routes) {
            await page.goto(url);
            const target = ready[url] || (url.includes('extended') ? '#replay-policy' : '#fault-window');
            await expect(page.locator(target)).toBeVisible();
            await page.evaluate(() => {
                for (const panel of document.querySelectorAll('main details')) panel.open = true;
            });
            for (const width of [320, 768]) {
                await page.setViewportSize({ width, height: 800 });
                for (const scale of [100, 200]) {
                    const clipped = await page.evaluate(async size => {
                        document.documentElement.style.fontSize = size + '%';
                        await document.fonts.ready;
                        const ctx = document.createElement('canvas').getContext('2d');
                        const controls = [...document.querySelectorAll('main select')].filter(n => n.offsetWidth);
                        if (!controls.length) return ['No visible choices'];
                        const errors = [];
                        for (const control of controls) {
                            const css = getComputedStyle(control);
                            ctx.font = css.fontWeight + ' ' + css.fontSize + ' ' + css.fontFamily;
                            const arrow = css.appearance === 'none' ? 0 : 18;
                            const space = control.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight) - arrow;
                            for (const option of control.options) {
                                if (ctx.measureText(option.label).width > space + 1) errors.push(control.id + ' ' + option.label);
                            }
                        }
                        return errors;
                    }, scale);
                    expect(clipped, url + ' at ' + width + 'px and ' + scale + '%').toEqual([]);
                }
            }
        }
    });
}

test('enlarged text and narrow lab controls reflow without sideways page scrolling', async ({ page }) => {
    for (const url of ['/', '/experience.html', '/telemetry.html', '/operations.html', '/verification.html']) {
        await page.goto(url);
        if (ready[url]) await expect(page.locator(ready[url])).toBeVisible();
        await page.setViewportSize({ width: 320, height: 720 });
        await layout(page);
        await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
        await layout(page);
        for (const link of await page.locator('.lab-bar .hm-eyebrow a').all()) {
            expect(await link.evaluate(el => el.getClientRects().length), 'One short link per line').toBe(1);
        }
        await page.setViewportSize({ width: 768, height: 900 });
        await layout(page);
    }
});

for (const [label, path, controls] of [
    ['menu', '/', ['.menu-toggle']],
    ['palette', '/', ['.menu-toggle', '#open-palette']],
    ['reviewed alert', '/telemetry.html', ['[data-choice=alert]', '#lab-evidence summary', '#inspector summary']],
    ['report revision', '/report.html', ['#check-all', '#sign', '#pending', '#show-diff']],
    ['queue comparison', '/operations.html?mission=capacity', ['#advance', '#next-step button', '#handoff summary']]
]) {
    test('accessibility after opening ' + label, async ({ page }) => {
        await page.addInitScript({ path: require.resolve('axe-core/axe.min.js') });
        await page.goto(path);
        for (const selector of controls) await page.locator(selector).click();
        if (label === 'palette') await expect(page.locator('#palette-search')).toBeFocused();
        await layout(page);
        await audit(page);
    });
}
