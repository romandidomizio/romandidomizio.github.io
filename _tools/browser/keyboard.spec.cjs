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

test('the rover guide follows the evidence and lands on a readable outcome', async ({ page }) => {
    await enlarged(page, '/telemetry.html');
    const result = page.locator('#lab-verdict');
    const step = page.locator('#guide-next');
    const clear = page.locator('[data-choice=clear]');
    await expect(clear).toBeVisible();
    await clear.press('Enter');
    await page.keyboard.press('Tab');
    await active(page.locator('#lab-evidence summary'));
    await page.keyboard.press('Tab');
    await active(step);
    await expect(step).toHaveAccessibleDescription(/training examples/);
    for (const cutoff of [31, 116, 117]) {
        await step.press('Enter');
        await active(result);
        await expect(result).toHaveAccessibleDescription(
            new RegExp('^Samples 4,635 to 4,684.*116 of 200 trees voted to flag.*Cutoff ' + cutoff + '\\.'));
        const bounds = await result.boundingBox();
        expect(bounds.y).toBeGreaterThan(3);
        expect(bounds.y + bounds.height).toBeLessThan(page.viewportSize().height - 3);
        if (cutoff === 116) await page.locator('[data-choice=alert]').press('Enter');
    }
    await expect(result).toHaveText('Cleared in error');
    await page.locator('[data-votes="116"]').press('Enter');
    await active(result);
    await expect(result).toHaveText('Your call');
    await expect(result).toHaveAccessibleDescription(/116 of 200 trees voted to flag.*Cutoff 116/);
    await expect(result).not.toHaveAccessibleDescription(/Differs/);
    await expect(page.locator('#lab-announcement')).toBeEmpty();
});

test('playback matches the selected window before the first toggle event', async ({ page }) => {
    await page.goto('/telemetry.html');
    const picker = page.locator('#lab-window');
    await expect(picker).toHaveValue('3550');
    // Opening a details element reveals its controls synchronously. A key
    // can arrive before the browser dispatches the queued toggle event.
    const readOnOpen = () => page.locator('#playback').evaluate(panel => {
        panel.open = true;
        const slider = panel.querySelector('#seek');
        const snapshot = {
            index: slider.valueAsNumber,
            label: slider.getAttribute('aria-valuetext'),
            previous: !panel.querySelector('#step-back').disabled,
            next: !panel.querySelector('#step-forward').disabled
        };
        panel.open = false;
        return snapshot;
    });
    for (const index of [139, 0, 242]) {
        if (index !== 139) await picker.selectOption({ index });
        const start = await picker.inputValue();
        expect(await readOnOpen()).toEqual({
            index, label: 'Window ' + (index + 1) + ', starts at ' + start,
            previous: index > 0, next: index < 242
        });
    }
});

test('both ends of rover playback retain keyboard control', async ({ page }) => {
    await enlarged(page, '/telemetry.html');
    const seek = page.locator('#seek');
    const playback = page.locator('#playback summary');
    await expect(playback).toBeVisible();
    await playback.press('Enter');
    await expect(seek).toBeVisible();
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
