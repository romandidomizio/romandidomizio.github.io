const { test, expect } = require('./site.cjs');

test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.locator('.menu-toggle').press('Enter');
    await page.locator('#open-palette').press('Enter');
    await expect(page.locator('#palette-search')).toBeFocused();
    await expect(page.locator('dialog nav a').first()).toBeVisible();
});

test('palette searches open the relevant work before examples and clear back to every link', async ({ page }) => {
    const query = page.locator('#palette-search');
    const links = page.locator('dialog nav a');
    const all = await links.allTextContents();
    for (const [term, href] of [
        ['AI', '/experience.html#assurance'], ['Python automation', '/experience.html#assurance'],
        ['software assurance', '/experience.html#assurance'], ['Kubernetes', '/experience.html#weownnet'],
        ['mobile app', '/sugar.html'], ['Sugar free', '/playground.html'],
        ['rover', '/telemetry.html?start=3550'], ['résumé', '/Roman-Di-Domizio-Resume.pdf'],
        ['email', '/#contact']
    ]) {
        await query.fill(term);
        await expect(links.first(), term).toHaveAttribute('href', href);
    }
    await query.fill('');
    await expect(links).toHaveText(all);
    await query.fill('software security assessments');
    await query.press('Enter');
    await expect(page.locator('#assurance')).toBeInViewport();
    await expect(page.locator('#assurance h2')).toHaveText('Cyber Systems Security Engineering Associate');
});

test('wrapped palette results stay inside their own links', async ({ page }) => {
    for (const [width, height, text] of [[390, 844, 100], [320, 720, 100], [844, 390, 100], [768, 900, 200]]) {
        await test.step(width + 'px at ' + text + '% text', async () => {
            await page.setViewportSize({ width, height });
            await page.evaluate(size => { document.documentElement.style.fontSize = size + '%'; }, text);
            await page.evaluate(() => document.fonts.ready);
            const overflow = await page.locator('dialog nav a').evaluateAll(links => {
                const range = document.createRange();
                return links.filter(link => {
                    range.selectNodeContents(link);
                    const box = link.getBoundingClientRect();
                    const label = range.getBoundingClientRect();
                    return label.top < box.top - 1 || label.bottom > box.bottom + 1 ||
                        label.left < box.left - 1 || label.right > box.right + 1;
                }).map(link => link.textContent);
            });
            expect(overflow, 'A line extends outside its link').toEqual([]);
            const closeLines = await page.locator('dialog button').evaluate(button => {
                const range = document.createRange();
                range.selectNodeContents(button);
                return new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size;
            });
            expect(closeLines, 'Keep the close button on one line').toBe(1);
        });
    }
});

for (const colorScheme of ['dark', 'light']) {
    test('empty palette search hint has sufficient contrast in ' + colorScheme, async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        const input = page.locator('#palette-search');
        await expect(input).toHaveAttribute('placeholder', /\S/);
        // Axe can defer this check when an ancestor has a gradient. Here the
        // field has its own solid fill. Include placeholder opacity explicitly.
        const ratio = await input.evaluate(field => {
            const css = getComputedStyle(field);
            const hint = getComputedStyle(field, '::placeholder');
            if (css.backgroundImage !== 'none' || !hint.color) throw new Error('Recheck the search field paint');
            const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
            function luminance(color, opacity) {
                ctx.fillStyle = color;
                ctx.globalAlpha = opacity;
                ctx.fillRect(0, 0, 1, 1);
                const pixel = ctx.getImageData(0, 0, 1, 1).data;
                if (pixel[3] !== 255) throw new Error('Recheck the background behind the search field');
                const [r, g, b] = Array.from(pixel, byte => {
                    const s = byte / 255;
                    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
                });
                return 0.2126 * r + 0.7152 * g + 0.0722 * b;
            }
            const background = luminance(css.backgroundColor, 1);
            const text = luminance(hint.color, Number(hint.opacity));
            return (Math.max(text, background) + 0.05) / (Math.min(text, background) + 0.05);
        });
        expect(ratio).toBeGreaterThanOrEqual(4.5);
    });
}
