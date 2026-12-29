const { test, expect } = require('./site.cjs');

async function enlarged(page, path) {
    await page.setViewportSize({ width: 320, height: 655 });
    await page.goto(path);
    await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
}

async function active(control) {
    await expect(control).toBeFocused();
    await expect(control).toBeInViewport();
}

test('a blocked claim can be reopened and followed back to the evidence with a keyboard', async ({ page }) => {
    await enlarged(page, '/report.html');
    const request = page.locator('#request-DTBC-0002');
    const reopen = page.locator('#reopen-DTBC-0002');
    for (const id of ['check-all', 'sign', 'pending']) {
        const button = page.locator('#' + id);
        await button.press('Enter');
        await active(button);
    }
    await expect(page.locator('#task')).toContainText('more evidence');
    await request.press('Enter');
    await active(reopen);
    await reopen.press('Enter');
    await active(request);
    await page.locator('#claim-DTBC-0002 a').first().press('Enter');
    await active(page.locator('#record-location summary'));
    await page.goBack();
    await expect(page.locator('#headline')).toContainText('Signoff blocked');
    await page.goForward();
    await active(page.locator('#record-location summary'));
});

test('both ends of rover playback retain keyboard control', async ({ page }) => {
    await enlarged(page, '/telemetry.html');
    const seek = page.locator('#seek');
    await page.locator('#playback summary').press('Enter');
    await seek.press('Home');
    await page.locator('#step-forward').press('Enter');
    await page.locator('#step-back').press('Enter');
    await active(seek);
    await expect(seek).toHaveValue('0');
    await seek.press('End');
    await page.locator('#step-back').press('Enter');
    await page.locator('#step-forward').press('Enter');
    await active(seek);
    await expect(seek).toHaveValue('242');
    await page.locator('#rewind').press('Enter');
    await page.locator('#play').press('Enter');
    await expect(page.locator('#lab-announcement')).toHaveText('');
    const values = page.locator('#sample-values .lab-scroll');
    await values.focus();
    await expect(page.locator('#play')).toHaveText('Play');
    await expect(values).toBeFocused();
    await expect(page.locator('#lab-announcement')).toContainText('Samples');
});

test('a tall preview starts at a visible heading and names both report routes', async ({ page }) => {
    await enlarged(page, '/operations.html?mission=audit');
    await page.locator('#build-own').press('Enter');
    await page.locator('#apply').press('Enter');
    await active(page.locator('#question'));
    await page.locator('#advance').press('Enter');
    await page.locator('#next-step button').press('Enter');
    await expect(page.getByRole('button', { name: /Review this draft.*missing/ })).toHaveCount(1);
    await expect(page.getByRole('button', { name: /Review this draft.*verified/ })).toHaveCount(1);
    await page.locator('#handoff summary').press('Enter');
    await expect(page.getByRole('button', { name: /Save handoff.*missing/ })).toHaveCount(1);
    await expect(page.getByRole('button', { name: /Save handoff.*verified/ })).toHaveCount(1);
});
