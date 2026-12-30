const { test, expect } = require('./site.cjs');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

async function stall({ page, delays }, target, data, trial) {
    const gate = Promise.withResolvers();
    await page.clock.install();
    await page.addInitScript(() => {
        window.failedData = 0;
        document.addEventListener('portfolio:data-error', () => window.failedData++);
    });
    delays.set(data, gate.promise);
    try {
        await Promise.all([
            page.waitForRequest('**' + data),
            page.goto(target, { waitUntil: 'commit' })
        ]);
        await page.clock.fastForward(10_000);
        await expect.poll(() => page.evaluate(() => window.failedData)).toBe(1);
        await trial();
    } finally { gate.resolve(); }
}

for (const [target, data, retry, result] of [
    ['/memory.html', '/data/memory/library.json', '#retry', '#memory-result'],
    ['/ask.html?mode=job', '/data/evidence.json', '#retry-load', '#message']
]) {
    test('retry the local data after a stalled request on ' + target, async ({ page, delays }) => {
        await stall({ page, delays }, target, data, async () => {
            await expect(page.locator('#load-status')).toHaveText(/retry|try again/);
            await expect(page.locator(result)).toBeHidden();
            await page.locator(retry).press('Enter');
            await expect(page.locator(result)).toBeVisible();
            await expect(page.locator(retry)).toBeHidden();
        });
    });
}

test('late evidence cannot activate a provider after the local draft is edited', async ({ page, delays }) => {
    const client = readFileSync(join(process.env.SITE_ROOT, 'js/assistant-client.js'), 'utf8');
    await page.route('/js/assistant-client.js', route => route.fulfill({
        contentType: 'text/javascript',
        body: client.replace('const enabled = false;', 'const enabled = location.hostname === "127.0.0.1";')
    }));
    await stall({ page, delays }, '/report.html', '/data/evidence.json', async () => {
        await page.locator('#pending').press('Enter');
        await expect(page.locator('#headline')).toContainText('Signoff blocked');
        await page.locator('#live summary').press('Enter');
        await expect(page.locator('#provider')).toContainText('Local drafting is active');
    });
    await page.locator('#restore').press('Enter');
    await expect(page.locator('#draft-tools')).toBeHidden();
});

test('the privacy notice needs no lab data, lab controls or provider request', async ({ page }) => {
    const paths = [];
    page.on('request', request => paths.push(new URL(request.url()).pathname));
    await page.goto('/privacy.html');
    await expect(page.locator('#provider-state')).toContainText('No live AI service');
    expect(paths).toContain('/js/privacy.js');
    expect(paths.filter(path => /^\/(?:api\/|data\/|js\/(?:lab-ui|data-integrity|assistant-http)\.js$)/.test(path))).toEqual([]);
});

test('an interrupted research manifest offers a full reload before replay', async ({ page, disconnect }) => {
    disconnect.add('/js/research-integrity.js');
    await page.goto('/telemetry.html?mode=extended&case=published-p-10-4684');
    const study = page.locator('#extended');
    await expect(study.getByRole('alert')).toContainText('could not load');
    await study.getByRole('button', { name: 'Reload lab' }).press('Enter');
    await expect(study.getByLabel('Recorded example · End sample')).toHaveValue('published-p-10-4684');
    await expect(study).toContainText('Route · Issue an alert');
    await expect(study.getByRole('alert')).toHaveCount(0);
});

test('an unavailable optional service module leaves the local answer and sources usable', async ({ page, disconnect }) => {
    const client = readFileSync(join(process.env.SITE_ROOT, 'js/assistant-client.js'), 'utf8');
    await page.route('/js/assistant-client.js', route => route.fulfill({
        contentType: 'text/javascript',
        body: client.replace('const enabled = false;', 'const enabled = location.hostname === "127.0.0.1";')
    }));
    const external = [];
    page.on('request', request => {
        if (new URL(request.url()).pathname.startsWith('/api/')) external.push(request.method());
    });
    disconnect.add('/js/assistant-http.js');
    await page.goto('/ask.html');
    await page.locator('#message').fill('What does Roman do?');
    await page.locator('#submit').click();
    await expect(page.locator('#answer-body')).toContainText('satellite ground software');
    await expect(page.locator('#answer-body a.citation').first()).toHaveAttribute('href', '/experience.html#assurance');
    await expect(page.locator('#service')).toBeHidden();
    expect(external).toEqual([]);
});
