const { test, expect } = require('./site.cjs');

test.use({ viewport: { width: 320, height: 655 } });

const spoilers = /Samples \d|\b\d,\d{3}\b|reviewer chose|Matches\.|Differs\.|Deferred\./;

async function plottedValues(panel) {
    const table = panel.getByRole('table', { name: /Normalized means/ });
    await expect(table.getByRole('rowheader')).toHaveText(Array.from({ length: 10 }, (_, i) => `${5 * i}–${5 * i + 4}`));
    return table.getByRole('cell').allTextContents();
}

test('a slow model and a failed challenge module keep answers hidden through recovery', async ({ page, delays, disconnect }) => {
    const gate = Promise.withResolvers();
    delays.set('/data/curiosity.json', gate.promise);
    disconnect.add('/js/rover-challenge.js');
    await page.goto('/telemetry.html?mode=challenge', { waitUntil: 'commit' });
    try {
        await expect(page.locator('#lab-status')).toContainText('Loading');
        expect(await page.locator('main').ariaSnapshot()).not.toMatch(spoilers);
    } finally { gate.resolve(); }
    await expect(page.locator('#challenge').getByRole('alert')).toBeVisible();
    expect(await page.locator('main').ariaSnapshot()).not.toMatch(spoilers);
    await page.getByRole('button', { name: 'Reload lab' }).click();
    await expect(page.locator('#blind-description')).toContainText('0 through 49');
    expect(await page.locator('main').ariaSnapshot()).not.toMatch(spoilers);
});

test('blind practice exposes every plotted mean and describes the next button with the answer', async ({ page }) => {
    const response = page.waitForResponse('**/data/curiosity.json');
    await page.goto('/telemetry.html?mode=challenge');
    const { means, bin, window } = await (await response).json();
    const panel = page.locator('#challenge');
    const disclosure = panel.locator('summary');
    await disclosure.press('Enter');
    for (let i = 0; i < 6; i++) {
        const values = await plottedValues(panel);
        expect(await page.locator('main').ariaSnapshot()).not.toMatch(spoilers);
        await panel.getByRole('button', { name: 'Flag', exact: true }).press('Enter');
        const answer = await panel.locator('#blind-answer').innerText();
        const first = Number(answer.match(/Samples ([\d,]+)/)[1].replaceAll(',', '')) / bin;
        expect(values).toEqual(means.slice(first, first + window / bin).map(v => v.toFixed(5)));
        const next = panel.getByRole('button', { name: /Next case|See practice results/ });
        await expect(next).toBeFocused();
        await expect(next).toHaveAccessibleDescription(answer);
        await next.press('Enter');
        await expect(panel.getByRole('heading')).toBeInViewport();
    }
    await expect(disclosure).toBeHidden();
    await panel.getByRole('button', { name: 'Reset challenge' }).press('Enter');
    await expect(disclosure).toBeVisible();
    await expect(panel.getByRole('table')).toHaveCount(0);
    await expect(panel.locator('#blind-answer')).toBeEmpty();
});

test('replay values, answers and policy changes stay accessible at 200% text', async ({ page }) => {
    const response = page.waitForResponse('**/data/research/cases.json');
    const id = 'published-c-1-550';
    await page.goto('/telemetry.html?mode=extended&case=' + id);
    const { cases } = await (await response).json();
    const panel = page.locator('#extended .lab-panel').first();
    await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
    await panel.locator('summary').filter({ hasText: 'plotted values' }).press('Enter');
    expect(await plottedValues(panel)).toEqual(cases.find(c => c.id === id).means.map(v => v.toFixed(5)));
    const answer = panel.locator('.lab-note[role=status]');
    await expect(panel.getByRole('status')).toHaveCount(2);
    await expect(answer).toBeEmpty();
    const flag = panel.getByRole('button', { name: 'Flag', exact: true });
    await flag.press('Enter');
    await expect(flag).toBeFocused();
    await expect(flag).toBeInViewport({ ratio: 0.95 });
    await expect(answer).toContainText('Endpoint 550 is marked');
    const policy = panel.getByLabel('Try a change');
    await policy.focus();
    for (const [value, result] of [['withoutEvidence', 'clear'], ['missing', 'review']]) {
        await policy.selectOption(value);
        await expect(policy).toBeFocused();
        await expect(policy).toBeInViewport({ ratio: 0.95 });
        await expect(answer).toBeEmpty();
        const notice = panel.getByRole('status').filter({ hasText: 'Changed rule → ' + result });
        await expect(notice).toBeInViewport();
        await expect(notice).toHaveAttribute('aria-atomic', 'true');
    }
});
