const { test, expect, download } = require('./site.cjs');

test('Mancala counts a fixed tree, demonstrates a tie and returns to the project', async ({ page }) => {
    await page.goto('/projects.html#mancala');
    await page.locator('#mancala a[href="/pruning.html"]').click();
    const reverse = page.locator('#reverse');
    await expect(reverse).toBeVisible();
    const board = page.locator('#board');
    const initial = await board.getAttribute('aria-label');
    await expect(page.locator('#full-count')).toHaveText('3,382');
    await expect(page.locator('#pruned-count')).toHaveText('914');
    await reverse.press('Enter');
    await expect(board).toHaveAttribute('aria-label', initial);
    await expect(page.locator('#comparison-status')).toContainText('alpha-beta visited 283');
    await expect(page.locator('#result')).toContainText('pit 5 with a score of +5');
    await expect(page.locator('#short-bar')).toHaveAttribute('width', (283000 / 3382).toFixed(2));
    await page.locator('#position').selectOption('opening');
    await expect(page.locator('#outcome')).toContainText('Pits 6 and 3 tie');
    await page.locator('#see-results').press('Enter');
    await expect(page.locator('#positions')).toBeInViewport();
    await reverse.press('Space');
    await expect(page.locator('#comparison-status')).toContainText('pit 3 with a score of +2');
    await expect(page.locator('#outcome')).toContainText('from 688 to 1,042');
    await page.locator('#present').click();
    await expect(page.locator('#present')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await expect(page.locator('#present')).toBeFocused();
    await expect(page.locator('#pruned-count')).toHaveText('1,042');
    await page.locator('#depth').selectOption('1');
    await expect(page.locator('#short-bar')).toHaveAttribute('width', '1000.00');
    await page.locator('#first-cut summary').press('Enter');
    await expect(page.locator('#cut')).toContainText('No move was skipped');
    await page.locator('#breakdown summary').press('Enter');
    await expect(page.locator('#move-counts tbody tr')).toHaveCount(6);
    await page.locator('#depth').selectOption('5');
    await page.locator('#position').selectOption('capture');
    await expect(page.locator('#turn')).toHaveText('North to move');
    const run = JSON.parse(await download(page.locator('#save')));
    expect(run).toMatchObject({
        schema: 'pit-search/1', config: { order: 'ascending', depth: 5, position: 'capture' },
        full: { visits: 2325, pit: 6, value: -14 }, pruned: { visits: 970, pit: 6, value: -14 }
    });
    await page.locator('#reset').press('Enter');
    await expect(board).toHaveAttribute('aria-label', initial);
    await expect(page.locator('#move-counts')).toBeHidden();
    await page.locator('#first-cut summary').click();
    await expect(page.locator('#cut')).toContainText('Skip South’s remaining pits 3, 4, 5');
    await page.locator('#project a[href="/projects.html#mancala"]').click();
    await expect(page.locator('#mancala-description')).toBeInViewport();
});

test('Mancala default and reverse examples remain useful before the module arrives', async ({ page, delays }) => {
    const gate = Promise.withResolvers();
    delays.set('/js/pruning-engine.js', gate.promise);
    await page.goto('/pruning.html', { waitUntil: 'commit' });
    try {
        await expect(page.locator('#outcome')).toContainText('283 visits');
        await expect(page.locator('#reverse')).toBeHidden();
        await expect(page.locator('#short-bar')).toHaveAttribute('width', (914000 / 3382).toFixed(2));
    } finally { gate.resolve(); }
    await expect(page.locator('#reverse')).toBeVisible();
    await page.locator('#reverse').dblclick();
    await expect(page.locator('#pruned-count')).toHaveText('914');
    await page.reload();
    await expect(page.locator('#order')).toContainText('1 to 6');
});

test.describe('Mancala without JavaScript', () => {
    test.use({ javaScriptEnabled: false });
    test('static entry, method and Back work in both directories', async ({ page }) => {
        for (const source of ['/labs.html#pruning', '/operations.html']) {
            await page.goto(source);
            await page.locator('a[href="/pruning.html"]').first().click();
            await expect(page.locator('#result')).toContainText('2,468 visits');
            await page.getByText('Rules, scoring and limits').click();
            await expect(page.locator('#method')).toContainText('Each call counts once');
            await page.goBack();
            await expect(page).toHaveURL(source);
            await page.goForward();
            await expect(page.locator('#outcome')).toContainText('283 visits');
        }
    });
});

test('large text keeps the move marker, every stone count and both selectors legible', async ({ page }) => {
    await page.goto('/pruning.html');
    await expect(page.locator('#reverse')).toBeVisible();
    await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
    for (const width of [320, 390, 768, 1024]) {
        await page.setViewportSize({ width, height: 800 });
        for (const [position, title] of [
            ['reply', 'After three moves'], ['opening', 'Opening'], ['capture', 'North’s capture']
        ]) {
            await page.locator('#position').selectOption(position);
            await expect(page.locator('#position-title')).toHaveText(title);
            await expect(page.locator('#board .chosen')).toHaveCount(1);
            const issues = await page.evaluate(async () => {
                await document.fonts.ready;
                const errors = [];
                const range = document.createRange();
                for (const row of document.querySelectorAll('.pit-row')) {
                    const box = row.getBoundingClientRect();
                    let last = box.left - 4;
                    for (const cell of row.children) {
                        const rect = cell.getBoundingClientRect();
                        range.selectNodeContents(cell);
                        const digit = range.getBoundingClientRect();
                        if (rect.left - last < 3.9 || rect.right > box.right + 1 ||
                            digit.left < rect.left || digit.right > rect.right) errors.push('Overlapping pits or digits');
                        last = rect.right;
                    }
                }
                const ctx = document.createElement('canvas').getContext('2d');
                for (const control of document.querySelectorAll('#settings select')) {
                    const css = getComputedStyle(control);
                    ctx.font = css.fontWeight + ' ' + css.fontSize + ' ' + css.fontFamily;
                    const width = control.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
                    const text = control.selectedOptions[0].label;
                    if (ctx.measureText(text).width > width + 1) errors.push('Clipped ' + text);
                }
                return errors;
            });
            expect(issues, position + ' at ' + width).toEqual([]);
        }
    }
});
