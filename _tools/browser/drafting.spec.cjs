const { test, expect, download, upload } = require('./site.cjs');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

test('local provider fixture rejects unverified wording and ignores a late canceled reply', async ({ page }) => {
    // The checked-in client must stay disabled. Only this page gets a modified
    // response, and both same-origin endpoints are synthetic Playwright routes.
    const source = file => readFileSync(join(process.env.SITE_ROOT, file), 'utf8');
    const client = source('js/assistant-client.js');
    const disabled = 'const enabled = false;';
    expect(client.startsWith(disabled)).toBe(true);
    const headers = { 'X-Portfolio-Fixture': '1' };
    const provider = {
        v: 1, provider: 'ollama', model: 'local-fixture', corpus: JSON.parse(source('data/evidence.json')).version
    };
    const submissions = [];
    await page.route('/api/health', route => route.fulfill({ headers, json: { ...provider, ready: true } }));
    await page.route('/api/assist', route => {
        const req = route.request();
        const { task, requestId, input } = req.postDataJSON();
        submissions.push({ task, method: req.method(), fields: Object.keys(input).sort() });
        const ids = input.statements.map(item => item.variant.id);
        if (submissions.length === 2) ids[0] = 'unverified';
        const result = { revision: input.revision, ids };
        return route.fulfill({ headers, json: { ...provider, mode: 'live', requestId, task, result } });
    });
    await page.route('/js/assistant-client.js', route => route.fulfill({
        contentType: 'text/javascript',
        body: client.replace(disabled, 'const enabled = location.hostname === "127.0.0.1";')
    }));
    // Delay delivery after the first reply is buffered. Aborting the network
    // alone cannot protect the newer edit when this valid response arrives.
    await page.addInitScript(() => {
        const original = window.fetch;
        window.fetch = async (...args) => {
            const response = await original(...args);
            if (new URL(args[0], location.href).href !== location.origin + '/api/assist' || window.releaseDraft) return response;
            const bytes = await response.arrayBuffer();
            return new Promise(resolve => {
                window.releaseDraft = () => resolve(new Response(bytes, { headers: response.headers }));
            });
        };
    });
    await page.goto('/report.html');
    await page.locator('#live summary').click();
    await expect(page.locator('#provider')).toContainText('Provider fixture');
    expect(submissions).toHaveLength(0);
    const send = page.locator('#redraft');
    const status = page.locator('#provider-result');
    await send.click();
    await page.waitForFunction(() => typeof window.releaseDraft === 'function');
    await expect(send).toBeDisabled();
    await page.locator('#pending').click();
    await expect(status).toContainText('canceled');
    await page.evaluate(() => {
        window.releaseDraft();
        return new Promise(resolve => requestAnimationFrame(() => resolve()));
    });
    await expect(page.locator('#headline')).toContainText('Signoff blocked');
    await expect(status).toContainText('canceled');
    await page.locator('#restore').click();
    await send.click();
    await expect(status).toContainText('No verified draft');
    await send.click();
    await expect(status).toContainText('Draft rechecked');
    await expect(page.locator('#verification')).toContainText('Provider fixture checked locally');
    const transfer = page.locator('#transfer summary');
    await transfer.click();
    const file = await download(page.locator('#save-file'));
    expect(JSON.parse(file).log.at(-1).source).toBe('fixture');
    await page.locator('#reset').click();
    await transfer.click();
    await upload(page.locator('#read-file'), file);
    await expect(page.locator('#verification')).toContainText('Replayed fixture wording');
    await page.locator('#check-all').click();
    await page.locator('#sign').click();
    await expect(page.locator('#verification')).toContainText('regenerated 3 of 3 statements');
    await page.locator('#inspector summary').click();
    const trace = await download(page.getByRole('button', { name: 'Export trace (JSON)' }));
    const draft = JSON.parse(trace).events.find(step => step.stepId === 'draft');
    expect(draft.reasonCode).toBe('fixture-replay');
    expect(draft.execution).toMatch(/synthetic fixture replay.*local revision \(3 of 3\)/i);
    expect(submissions).toEqual(Array(3).fill({ task: 'report', method: 'POST', fields: ['revision', 'statements'] }));
});

test('a provider that ignores cancellation cannot hold the report or publish a late result', async ({ page }) => {
    const source = file => readFileSync(join(process.env.SITE_ROOT, file), 'utf8');
    const mock = {
        v: 1, provider: 'openai', model: 'hosted-fixture',
        corpus: JSON.parse(source('data/evidence.json')).version
    };
    await page.clock.install();
    await page.route('/js/assistant-client.js', route => route.fulfill({
        contentType: 'text/javascript',
        body: source('js/assistant-client.js').replace('const enabled = false;',
            'const enabled = location.hostname === "127.0.0.1";')
    }));
    await page.route('/api/health', route => route.fulfill({
        headers: { 'X-Portfolio-Fixture': '1' }, json: { ...mock, ready: true }
    }));
    await page.addInitScript(mock => {
        const fetch = window.fetch;
        window.tries = 0;
        window.fetch = (url, options) => {
            if (new URL(url, location.href).pathname !== '/api/assist') return fetch(url, options);
            window.tries++;
            const { input, requestId, task } = JSON.parse(options.body);
            const result = { revision: input.revision, ids: input.statements.map(s => s.variant.id) };
            const reply = new Response(JSON.stringify({ ...mock, requestId, task, mode: 'live', result }),
                { headers: { 'Content-Type': 'application/json', 'X-Portfolio-Fixture': '1' } });
            if (window.tries > 1) return Promise.resolve(reply);
            return new Promise(resolve => { window.finishLate = () => resolve(reply); });
        };
    }, mock);
    await page.goto('/report.html');
    await page.locator('#live summary').press('Enter');
    const submit = page.locator('#redraft');
    const status = page.locator('#provider-result');
    await submit.press('Enter');
    await page.waitForFunction(() => Boolean(window.finishLate));
    await page.clock.fastForward(27_000);
    await expect(status).toContainText('No verified draft');
    await expect(submit).toBeEnabled();
    await page.evaluate(() => window.finishLate());
    await expect(status).toContainText('No verified draft');
    expect(await page.evaluate(() => window.tries)).toBe(1);
    await submit.press('Enter');
    await expect(status).toContainText('Draft rechecked');
    expect(await page.evaluate(() => window.tries)).toBe(2);
});
