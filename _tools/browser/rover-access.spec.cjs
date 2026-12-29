const { test, expect } = require('./site.cjs');

test.use({ viewport: { width: 320, height: 655 } });

const spoilers = /Samples \d|\b\d,\d{3}\b|reviewer chose|Matches\.|Differs\.|Deferred\./;

async function skipAndTraverse(page, check) {
    const url = page.url();
    await page.getByRole('link', { name: 'Skip to main content' }).press('Enter');
    await expect(page).toHaveURL(url + '#main');
    await expect(page.locator('#main')).toBeFocused();
    await check();
    await page.goBack();
    await expect(page).toHaveURL(url);
    await check();
    await page.goForward();
    await expect(page).toHaveURL(url + '#main');
    await check();
}

test('Skip and fragment history keep the original decision and the tree under inspection', async ({ page }) => {
    await page.goto('/telemetry.html');
    await page.locator('[data-choice=clear]').press('Enter');
    await page.locator('#contributions summary').first().press('Enter');
    await page.getByText('Follow one tree from root to vote').press('Enter');
    const tree = page.getByLabel('Tree number');
    await tree.fill('17');
    await skipAndTraverse(page, async () => {
        await expect(tree).toHaveValue('17');
        await expect(page.locator('#lab-answer')).toContainText('correct clear');
    });
});

test('Skip and fragment history keep the blind deck on the next unanswered case', async ({ page }) => {
    await page.goto('/telemetry.html?mode=challenge');
    await page.locator('#challenge').getByRole('button', { name: 'Clear' }).press('Enter');
    await page.getByRole('button', { name: 'Next case' }).press('Enter');
    await skipAndTraverse(page, async () => {
        await expect(page.locator('#blind-case')).toContainText('Case 2');
        expect(await page.locator('main').ariaSnapshot()).not.toMatch(spoilers);
    });
});

test('Skip and fragment history preserve an edited sandbox after selecting another window', async ({ page }) => {
    await page.goto('/telemetry.html?mode=sandbox');
    const panel = page.locator('#sandbox');
    await panel.locator('#fault-window').selectOption('4635');
    await panel.getByLabel('Seed', { exact: true }).fill('123');
    await expect(page).toHaveURL(/start=4635$/);
    await skipAndTraverse(page, async () => {
        await expect(panel.getByLabel('Seed', { exact: true })).toHaveValue('123');
        await expect(panel.locator('#fault-window')).toHaveValue('4635');
    });
});

test('Skip keeps replay work while real history restores the requested case and mode', async ({ page }) => {
    await page.goto('/telemetry.html?mode=extended&case=published-c-1-550');
    const replay = page.locator('#replay-case');
    await replay.selectOption('published-c-1-2155');
    const extended = page.locator('#extended');
    await extended.locator('#replay-policy').selectOption('withoutEvidence');
    await extended.locator('[data-action=review]').press('Enter');
    await skipAndTraverse(page, async () => {
        await expect(replay).toHaveValue('published-c-1-2155');
        await expect(extended.locator('#replay-policy')).toHaveValue('withoutEvidence');
        await expect(extended).toContainText('You deferred the decision');
    });
    await page.goBack();
    await page.goBack();
    await expect(replay).toHaveValue('published-c-1-550');
    await page.goForward();
    await expect(replay).toHaveValue('published-c-1-2155');
    await page.locator('[data-mode=original]').press('Enter');
    await expect(page.locator('#lab-window')).toHaveValue('3550');
    await page.goBack();
    await expect(replay).toHaveValue('published-c-1-2155');
    await page.goForward();
    await expect(page.locator('#lab-window')).toBeVisible();
});

async function plottedValues(panel) {
    const table = panel.getByRole('table', { name: /Normalized means/ });
    await expect(table.getByRole('rowheader')).toHaveText(Array.from({ length: 10 }, (_, i) => `${5 * i}–${5 * i + 4}`));
    return table.getByRole('cell').allTextContents();
}

async function holdRequest(page, delays, path, start, check) {
    const gate = Promise.withResolvers();
    delays.set(path, gate.promise);
    try {
        await Promise.all([page.waitForRequest('**' + path), start()]);
        await check();
    } finally { gate.resolve(); }
}

test('an unanswered P-10 request offers the independent study immediately, then recovery', async ({ page, delays }) => {
    await page.clock.install();
    const status = page.locator('#lab-status');
    const replay = status.getByRole('link', { name: /recorded evaluation/ });
    await holdRequest(page, delays, '/data/curiosity.json',
        () => page.goto('/telemetry.html?start=4635&votes=116', { waitUntil: 'commit' }), async () => {
            await expect(status).toContainText('Loading');
            await expect(replay).toHaveAttribute('href', '/telemetry.html?mode=extended');
            await page.clock.fastForward(10_000);
            await expect(status).toContainText('could not load');
            await expect(replay).toBeVisible();
            await status.getByRole('button', { name: 'Reload lab' }).press('Enter');
        });
    await expect(page.locator('#lab-window')).toHaveValue('4635');
    await expect(page.locator('#lab-cutoff')).toHaveValue('116');
});

test('the recorded evaluation opens before a delayed P-10 model arrives', async ({ page, delays }) => {
    await holdRequest(page, delays, '/data/curiosity.json',
        () => page.goto('/telemetry.html?mode=challenge', { waitUntil: 'commit' }), async () => {
            await page.locator('#lab-status').getByRole('link', { name: /recorded evaluation/ }).press('Enter');
            await expect(page.locator('#replay-case')).toBeVisible();
            await expect(page).toHaveURL(/\?mode=extended$/);
        });
});

test('a late replay cannot replace a newer decision after timeout and retry', async ({ page, delays }) => {
    await page.clock.install();
    const path = '/data/research/cases.json';
    // Deliver a genuine delayed body even if a transport ignores cancellation.
    await page.addInitScript(path => {
        const fetch = window.fetch;
        window.fetch = (input, init) => {
            if (input !== path) return fetch(input, init);
            window.fetch = fetch;
            init.signal?.addEventListener('abort', () => { window.canceledReplay = true; });
            return fetch(input, { ...init, signal: undefined });
        };
    }, path);
    const replay = page.locator('#extended');
    let late;
    await holdRequest(page, delays, path,
        () => page.goto('/telemetry.html?mode=extended&case=published-c-1-550', { waitUntil: 'commit' }), async () => {
            await page.clock.fastForward(10_000);
            await expect(replay.getByRole('alert')).toBeVisible();
            expect(await page.evaluate(() => window.canceledReplay)).toBe(true);
            await replay.getByRole('button', { name: 'Retry' }).press('Enter');
            await expect(page.locator('#replay-case')).toHaveValue('published-c-1-550');
            await replay.locator('[data-action=review]').press('Enter');
            late = page.waitForResponse('**' + path);
        });
    await (await late).finished();
    await expect(replay).toContainText('You deferred the decision');
});

test('a superseded model leaves the selected replay usable', async ({ page, delays }) => {
    await page.goto('/telemetry.html?mode=extended&case=published-c-1-550');
    const replay = page.locator('#replay-case');
    await expect(replay).toHaveValue('published-c-1-550');
    await page.evaluate(() => {
        const fetch = window.fetch;
        window.fetch = (input, init) => {
            if (input === '/data/curiosity.json') {
                window.fetch = fetch;
                init.signal?.addEventListener('abort', () => { window.canceledModel = true; });
            }
            return fetch(input, init);
        };
    });
    await holdRequest(page, delays, '/data/curiosity.json',
        () => page.locator('[data-mode=original]').press('Enter'), async () => {
            await page.goBack();
            await expect(replay).toHaveValue('published-c-1-550');
            expect(await page.evaluate(() => window.canceledModel)).toBe(true);
            await page.locator('#replay-policy').selectOption('withoutEvidence');
        });
    await expect(page.locator('#replay-policy')).toHaveValue('withoutEvidence');
    await expect(page.locator('#lab-fallback')).toBeHidden();
});

test('a stalled channel or sandbox file retries independently of the current study', async ({ page, delays }) => {
    await page.clock.install();
    await page.goto('/telemetry.html?mode=extended&case=published-c-1-550');
    const panel = page.locator('#extended');
    await panel.locator('[data-action=review]').press('Enter');
    await holdRequest(page, delays, '/data/research/channels/published-c-1.json',
        () => panel.getByText(/Explore the entire/).press('Enter'), async () => {
            await page.clock.fastForward(10_000);
            await expect(panel).toContainText('You deferred the decision');
            await panel.getByRole('button', { name: 'Retry channel' }).press('Enter');
            await expect(panel.getByLabel('Select a sample')).toHaveValue('550');
        });
    await holdRequest(page, delays, '/data/signal.json',
        () => page.locator('[data-mode=sandbox]').press('Enter'), async () => {
            await page.clock.fastForward(10_000);
            await page.locator('#sandbox').getByRole('button', { name: 'Retry' }).press('Enter');
            await expect(page.locator('#fault-window')).toHaveValue('3550');
        });
});

test('a lost sandbox dependency offers a fresh document for its module retry', async ({ page, disconnect }) => {
    disconnect.add('/js/signal-lab.js');
    await page.goto('/telemetry.html?mode=sandbox&start=4635');
    await page.locator('#sandbox').getByRole('button', { name: 'Reload lab' }).press('Enter');
    await expect(page.locator('#fault-window')).toHaveValue('4635');
});

test('a rejected replay recovers without clearing the original decision', async ({ page, disconnect }) => {
    await page.goto('/telemetry.html');
    await page.locator('[data-choice=clear]').press('Enter');
    disconnect.add('/data/research/results.json');
    await page.locator('[data-mode=extended]').press('Enter');
    await page.locator('#extended').getByRole('button', { name: 'Retry' }).press('Enter');
    await expect(page.locator('#replay-case')).toBeVisible();
    await page.locator('[data-mode=original]').press('Enter');
    await expect(page.locator('#lab-answer')).toContainText('correct clear');
});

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

test('a return visit avoids stale unversioned rover modules, charts and navigation', async ({ page }) => {
    // An earlier chart module exposed drawSignal but no timeline or shared plot.
    const cached = [];
    await page.route(/\/js\/(?:telemetry(?:-chart|-engine)?|navigation)\.js$/, route => {
        cached.push(route.request().url());
        return route.fulfill({ contentType: 'text/javascript', body: 'export function drawSignal() {}' });
    });
    await page.goto('/telemetry.html?start=4635&votes=116');
    await expect(page.locator('#lab-window')).toHaveValue('4635');
    await page.locator('#guide-next').press('Enter');
    await expect(page.locator('#lab-verdict')).toHaveText('Cleared in error');
    await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', 'noindex');
    expect(cached).toEqual([]);
});

for (const viewport of [
    { width: 320, height: 568 }, { width: 390, height: 844 }, { width: 844, height: 390 }
]) {
    test('return from an automatic miss to a visible decision at ' + viewport.width + 'px', async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.goto('/telemetry.html?start=4635&votes=117');
        await expect(page.locator('.lab-intro')).toContainText('I trained on recorded NASA telemetry');
        const restore = page.getByRole('button', { name: 'Restore human review' });
        const result = page.locator('#lab-verdict');
        await expect(restore).toHaveAccessibleDescription(/cutoff of 116/);
        await restore.click();
        await expect(result).toBeFocused();
        await expect(page.locator('#lab-choice')).toBeInViewport({ ratio: 1 });
        await expect(page.locator('#lab-cutoff')).toHaveValue('116');
        await expect(restore).toBeHidden();
        await page.locator('[data-choice=alert]').click();
        await page.locator('[data-votes="117"]').click();
        await expect(result).toHaveText('Cleared in error');
        await expect(result).toBeInViewport();
        await expect(restore).toBeInViewport({ ratio: 1 });
        const preset = page.locator('[data-votes="116"]');
        await preset.evaluate(button => button.scrollIntoView({ block: 'center' }));
        await preset.click();
        await expect(result).toBeFocused();
        await expect(page.locator('#lab-choice')).toBeInViewport({ ratio: 1 });
        await expect(result).toHaveText('Your call');
        await expect(page.locator('#lab-answer')).toBeHidden();
        const slider = page.locator('#lab-cutoff');
        await slider.press('ArrowRight');
        await expect(slider).toHaveValue('117');
        await expect(slider).toBeFocused();
        await page.goto('/telemetry.html?start=4625&votes=130');
        await expect(restore).toHaveAccessibleDescription(/cutoff of 123/);
        await restore.click();
        await expect(slider).toHaveValue('123');
        await expect(result).toHaveText('Your call');
        await expect(page.locator('#lab-choice')).toBeInViewport({ ratio: 1 });
    });
}

test('the chart has an accessible name before the first size notification', async ({ page }) => {
    await page.addInitScript(() => {
        const Observer = window.ResizeObserver;
        window.ResizeObserver = class extends Observer {
            observe(target, options) {
                if (target.id !== 'signal-chart') return super.observe(target, options);
                window.observeSignal = () => super.observe(target, options);
            }
        };
    });
    await page.goto('/telemetry.html?start=4635&votes=117');
    await expect(page.locator('#lab-window')).toHaveValue('4635');
    const signal = page.locator('#signal-chart');
    await expect(signal.locator('polyline')).toHaveCount(0);
    await expect(signal).toHaveAccessibleName(/Normalized P-10 signal.*five readings/);
    await page.evaluate(() => window.observeSignal());
    await expect(signal.locator('polyline')).toBeVisible();
    await expect(signal).toHaveAccessibleName(/5-reading means from 4635 through 4684.*First 0\.15, last 0\.69/);
});
