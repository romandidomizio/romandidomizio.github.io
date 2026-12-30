const { test, expect, download, upload } = require('./site.cjs');

test('Ask opens the same three missions by keyboard in Operations order', async ({ page }) => {
    const cases = [
        ['audit', /record is missing/, 'Location record · missing'],
        ['capacity', /two workers/, '2 workers · private memory'],
        ['rover', /rover alert/, 'Start 4,635 · Cutoff of 117 votes']
    ];
    await page.goto('/operations.html');
    await expect(page.locator('[data-mission][aria-current]')).toHaveAttribute('data-mission', 'audit');
    await expect(page.locator('[data-mission]')).toHaveText(['Evidence', 'Capacity', 'Rover']);
    const demos = page.locator('#quick-launch li');
    await expect(demos.first()).toContainText('Fictional observatory');
    await expect(demos.locator('span a')).toHaveText([
        'Lockheed Martin Space', 'Lockheed Martin Space', 'WeOwnNet', 'The Verse', 'The Verse',
        'Sugar', 'Local AI system', 'Mancala agents', 'Curiosity telemetry'
    ]);
    await expect(demos.first().locator('a').first()).toHaveAttribute('href', '/verification.html');
    await expect(demos.last()).toContainText('Recorded NASA data');
    await expect(demos.last().locator('a').first()).toHaveAttribute('href', '/telemetry.html?start=3550');
    await expect(page.locator('#walkthrough h3')).toHaveText([/Evidence/, /Allocation/, /Signal/]);
    expect(await page.locator('#source-select option').evaluateAll(options => options.map(o => o.value)))
        .toEqual(cases.map(([id]) => id));
    for (const [id, name, settings] of cases) {
        await page.goto('/ask.html?mode=scenario');
        const starters = page.locator('#starters');
        await expect(starters.locator('button')).toHaveText(cases.map(([, pattern]) => pattern));
        await starters.getByRole('button', { name }).press('Enter');
        await expect(page.locator('#answer')).toBeFocused();
        await page.keyboard.press('Tab');
        await expect(page.getByRole('button', { name: 'Open preview' })).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(page).toHaveURL('/operations.html?mission=' + id);
        await expect(page.locator('#source-select')).toHaveValue(id);
        await expect(page.locator('#preview p').first()).toContainText(settings);
        await expect(page.locator('#output')).toBeHidden();
    }
});

for (const [mission, schema, first, second] of [
    ['audit', 'archive-assessment/1', 'Signoff blocked', 'Draft ready'],
    ['rover', 'rover-evidence/1', 'Pending human review', 'Differs from the recorded label'],
    ['capacity', 'memory/1', '198/200', 'Simulation withheld']
]) {
    test('review and replay the ' + mission + ' handoff', async ({ page }) => {
        await page.goto('/labs.html');
        await page.locator('#operations a[href="/operations.html?mission=' + mission + '"]').click();
        const progress = page.locator('#progress');
        const cards = page.locator('.mission-card');
        await expect(page.locator('#advance')).toBeVisible();
        await page.locator('#advance').press('Enter');
        await expect(progress).toContainText('Checkpoint');
        const result = page.locator('#outcome');
        await expect(result).toBeFocused();
        await expect(result).toHaveAccessibleDescription(/.+/);
        const initial = await result.innerText();
        await page.locator('#handoff summary').click();
        const handoff = JSON.parse(await download(page.locator('#handoff button').first()));
        expect(handoff.schema).toBe(schema);
        if (mission === 'audit') {
            expect(handoff.provenance.origin).toMatch(/fictional/i);
            expect(handoff.provenance.execution).toMatch(/Local rule checks/);
        }
        if (mission === 'capacity') {
            expect(handoff.origin).toMatch(/fictional/i);
            expect(handoff.mode).toMatch(/Local role simulation/);
        }
        await page.locator('#next-step button').click();
        await expect(progress).toContainText('Run finished');
        await expect(cards.first()).toContainText(first);
        await expect(cards.last()).toContainText(second);
        await expect(result).toBeFocused();
        await expect(result).not.toHaveText(initial);
        if (mission === 'rover') {
            await expect(cards.first()).toContainText('116 of 200 trees voted to flag the window. At a cutoff of 116, the forest flagged it.');
            await expect(cards.last()).toContainText('116 of 200 trees voted to flag the window. At a cutoff of 117, the forest cleared it.');
        }
        await expect(result).toHaveAccessibleDescription(new RegExp(mission === 'capacity' ?
            'Local 198 of 200 completed.*Hybrid 200 of 200 completed.*Simulation withheld' : first + '.*' + second));
        const original = await cards.allInnerTexts();
        await page.locator('#retry').click();
        await expect(progress).toContainText('Checkpoint');
        await page.locator('#next-step button').click();
        await expect(progress).toContainText('Run finished');
        expect(await cards.allInnerTexts()).toEqual(original);
        if (mission === 'audit') {
            await cards.first().getByRole('button', { name: 'Review this draft' }).click();
            await expect(page.locator('#headline')).toContainText('Signoff blocked');
        }
    });
}

test('fork, reject invalid changes, export and restore only a validated scenario', async ({ page }) => {
    await page.goto('/operations.html?mission=rover');
    await page.locator('#advance').click();
    await page.locator('#fork').click();
    await page.locator('#setting-votes').fill('999');
    await page.locator('#apply').click();
    await expect(page.locator('#builder-note')).toContainText('range');
    await page.locator('#setting-votes').fill('130');
    await page.locator('#apply').click();
    await expect(page.locator('#preview')).toContainText('130 votes');
    await expect(page).toHaveURL('/operations.html?mission=rover');
    await page.locator('#save summary').click();
    const file = await download(page.locator('#export'));
    const plan = JSON.parse(file);
    expect(plan).toMatchObject({ controls: { votes: 130 }, steps: ['curiosity', 'incident'] });
    const field = page.locator('#import');
    for (const invalid of [
        { ...plan, schema: 'decision-scenario/0' }, { ...plan, steps: ['memory', 'incident'] },
        { ...plan, source: 'unregistered' }, { ...plan, prompt: 'unsupported field' }
    ]) {
        await upload(field, JSON.stringify(invalid));
        await expect(page.locator('#file-note')).toContainText('unchanged');
        await expect(page.locator('#preview')).toContainText('130 votes');
    }
    await page.locator('#reset').click();
    await expect(page.locator('#preview')).toContainText('116 votes');
    await page.locator('#save summary').click();
    await upload(field, file);
    await expect(page.locator('#progress')).toContainText('Validated');
    await expect(page.locator('#output')).toBeHidden();
    await expect(page.locator('#preview')).toContainText('130 votes');
    await page.goto('/operations.html?mission=rover&mission=capacity');
    await expect(page.locator('#progress')).toContainText('Unknown preset');
    await expect(page.locator('#output')).toBeHidden();
});

test('pause a slow step, cancel it at the handoff and retry after a lost model', async ({ page, disconnect, delays }) => {
    await page.goto('/operations.html?mission=rover');
    await page.locator('#build-own').click();
    await page.locator('#review').uncheck();
    await page.locator('#apply').click();
    const model = '/data/curiosity.json';
    const gate = Promise.withResolvers();
    delays.set(model, gate.promise);
    const status = page.locator('#progress');
    try {
        await page.locator('#run-all').click();
        await page.locator('#pause').click();
        await expect(status).toContainText('Pausing');
    } finally { gate.resolve(); }
    await expect(status).toContainText('Paused.');
    await page.locator('#cancel').click();
    await expect(status).toContainText('Run canceled');
    disconnect.add(model);
    await page.locator('#retry').click();
    await expect(status).toContainText('No verified output');
    await expect(page.locator('#comparison')).toBeHidden();
    await page.locator('#retry').click();
    await expect(status).toContainText('Run finished');
    await expect(page.locator('#comparison')).toContainText('Pending human review');
});

test('a missing model or retrieval file leaves a recovery path', async ({ page, disconnect }) => {
    disconnect.add('/data/curiosity.json');
    await page.goto('/telemetry.html?start=4635&votes=116');
    await expect(page.locator('#lab-status')).toContainText('could not load');
    await expect(page.locator('#lab')).toBeHidden();
    await page.getByRole('button', { name: 'Reload lab' }).click();
    await expect(page.locator('#lab-window')).toHaveValue('4635');
    await expect(page.locator('#lab-cutoff')).toHaveValue('116');
    disconnect.add('/data/memory/library.json');
    await page.goto('/memory.html?example=ranking');
    await expect(page.locator('#retry')).toBeVisible();
    await expect(page.locator('#workbench')).toBeHidden();
    await page.locator('#retry').click();
    await expect(page.locator('#memory-result')).toContainText('lexical');
});

test('shortened missions agree on the preview, result, settings and trace', async ({ page }) => {
    const scripts = [];
    page.on('request', request => scripts.push(new URL(request.url()).pathname));
    for (const preset of ['audit', 'rover', 'capacity']) {
        await page.goto('/operations.html?mission=' + preset);
        await page.locator('#build-own').click();
        await page.locator('#step-select').selectOption('one');
        await page.locator('#apply').click();
        await expect(page.locator('#steps li')).toHaveCount(1);
        await expect(page.locator('#limits')).not.toHaveText(/draft|summary|queue|two recovery/i);
        await page.locator('#advance').click();
        await expect(page.locator('#progress')).toContainText('Run finished');
        await page.locator('#save summary').click();
        const scenario = JSON.parse(await download(page.locator('#export')));
        await expect(page.locator('#source')).toHaveText(scenario.origin);
        await expect(page.locator('#limits')).toContainText(scenario.execution);
        await expect(page.locator('#outcome-lead')).toContainText(scenario.execution);
        await expect(page.locator('#handoff summary')).toContainText('output');
        await page.locator('#inspector summary').click();
        await expect(page.locator('#inspector .lab-component')).not.toContainText(/draft|summary|queue|two recovery/i);
        const trace = JSON.parse(await download(page.getByRole('button', { name: 'Export trace (JSON)' })));
        expect(trace.origin).toBe(scenario.origin);
        expect(trace.execution).toBe(scenario.execution);
        expect(trace.events.map(row => row.execution)).toEqual([scenario.execution, scenario.execution]);
    }
    expect(scripts).not.toContain('/js/report-engine.js');
    expect(scripts).not.toContain('/js/inference-engine.js');
});

test('a single worker fits the limit even when both recovery plans miss a target', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/operations.html?mission=capacity');
    await page.locator('#build-own').click();
    await page.locator('#seed').fill('2740');
    await page.locator('#setting-replicas').fill('1');
    await page.locator('#apply').click();
    await expect(page.locator('#explain')).toContainText('original brief proposed six workers');
    await expect(page.locator('#preview')).toContainText('1 worker · shared memory');
    await page.locator('#advance').click();
    await page.locator('#next-step button').click();
    await expect(page.locator('#outcome')).toHaveAccessibleDescription(
        /Local 138 of 200 completed, target missed.*Hybrid 200 of 200 completed, target missed/);
    await expect(page.locator('#comparison')).toContainText('simulated $0.20 budget');
    await expect(page.locator('#comparison')).toContainText('p95 of completed requests');
    await page.locator('#inspector summary').click();
    await page.locator('[data-step="inference.run"]').click();
    await expect(page.locator('.lab-component')).toContainText('Hybrid missed the cost target');
    const trace = JSON.parse(await download(page.getByRole('button', { name: 'Export trace (JSON)' })));
    expect(trace.events.find(e => e.stepId === 'inference.run')).toMatchObject({
        status: 'complete', reasonCode: 'local-missed-hybrid-missed'
    });
    await page.getByText('Inspect queue', { exact: true }).click();
    await expect(page.locator('#inference-result')).toContainText('138 done');
    expect(new URL(page.url()).searchParams.get('replicas')).toBe('1');
});
