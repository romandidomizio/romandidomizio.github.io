const { test, expect, download, missing, expectTextReady } = require('./site.cjs');

test('phone menu remains usable while navigation.js is delayed', async ({ page, delays }) => {
    const gate = Promise.withResolvers();
    await page.setViewportSize({ width: 320, height: 480 });
    delays.set('/js/navigation.js', gate.promise);
    await page.goto('/', { waitUntil: 'commit' });
    const menu = page.locator('.site-menu');
    const toggle = page.locator('.menu-toggle');
    try {
        await expect(page.locator('.hm-hero .hm-resume')).toBeInViewport({ ratio: 0.99 });
        await toggle.press('Enter');
        await expect(menu).toHaveJSProperty('open', true);
        await expect(page.locator('#site-navigation a[href="/experience.html"]')).toBeVisible();
    } finally { gate.resolve(); }
    await page.waitForLoadState();
    await expect(menu).toHaveJSProperty('open', true);
    await page.keyboard.press('Escape');
    await expect(toggle).toBeFocused();
    await expect(menu).toHaveJSProperty('open', false);
    await toggle.click();
    await page.setViewportSize({ width: 1440, height: 844 });
    await expect(menu).toHaveJSProperty('open', false);
    await expect(page.locator('#open-palette')).toBeVisible();
});

test('the first experience card opens a fictional evidence review without changing the two main actions', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    const main = page.locator('.hm-hero-cta a');
    await expect(main).toHaveText([/^Work experience/, 'See my projects']);
    await expect(main.first()).toHaveAttribute('href', '/experience.html');
    await expect(main.last()).toHaveAttribute('href', '/projects.html');
    const card = page.locator('.hm-selected article').first();
    await expect(card.locator('h3')).toHaveText('Lockheed Martin Space');
    const tryReview = card.getByRole('link', { name: /Demo · Fictional review/ });
    await expect(tryReview).toHaveAttribute('href', '/operations.html?mission=audit');
    await expectTextReady(page);
    await tryReview.press('Enter');
    await expect(page.locator('#source')).toContainText(/fictional/i);
    await page.locator('#advance').press('Enter');
    await expect(page.locator('#progress')).toContainText('Checkpoint');
    await page.locator('#next-step button').press('Enter');
    await expect(page.locator('.mission-card').first()).toContainText('Signoff blocked');
    await expectTextReady(page);
    await page.goBack();
    await expect(tryReview).toBeVisible();
    await expect(card.getByRole('link', { name: /How the tools work/ })).toHaveAttribute('href', '/experience.html#assurance');
    await expectTextReady(page);
});

test('report visitors can check the role and return without losing their signoff', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/report.html');
    await page.locator('#check-all').click();
    await page.locator('#sign').click();
    const work = page.getByRole('link', { name: /^My role at Lockheed Martin Space/ });
    await work.press('Enter');
    await expect(page.locator('#case')).toBeInViewport();
    await expect(page.locator('#case')).toContainText('I designed this example separately');
    await expect(page.locator('#case a[href="/experience.html#assurance"]')).toBeVisible();
    await page.goBack();
    await expect(work).toBeInViewport();
    await expect(work).toBeFocused();
    await expect(page.locator('#headline')).toContainText('Signed');
    await page.goForward();
    await expect(page.locator('#case')).toBeInViewport();
    await expect(page.locator('#headline')).toContainText('Signed');
});

test.describe('without JavaScript', () => {
    test.use({ javaScriptEnabled: false, hasTouch: true });
    test('native navigation, résumé, case studies and contact', async ({ page }) => {
        await page.setViewportSize({ width: 360, height: 568 });
        await page.goto('/');
        await expect(page.locator('.hm-hero .hm-resume')).toBeInViewport({ ratio: 0.99 });
        await expect(page.locator('#contact-email')).toHaveAttribute('href', /^mailto:/);
        await page.locator('.menu-toggle').tap();
        await expectTextReady(page);
        await page.locator('#site-navigation a[href="/projects.html"]').tap();
        const featured = page.locator('.study-cards article');
        await expect(featured.first()).toHaveAttribute('id', 'sugar');
        await expect(featured.first().locator('.hm-btn-primary')).toHaveAttribute('href', '/sugar.html');
        for (const project of ['sugar', 'curiosity']) {
            await expectTextReady(page);
            await page.locator('#' + project + ' a[href="/' + project + '.html"]').tap();
            await expect(page.locator('h1')).toContainText(new RegExp(project, 'i'));
            await expectTextReady(page);
            await page.locator('main a[href="/projects.html#' + project + '"]').tap();
            await expect(page.locator('#' + project)).toBeInViewport();
        }
    });

    test('profile links work without scripts and keep independent demos separate from role evidence', async ({ page }) => {
        const loaded = [];
        page.on('request', req => loaded.push(new URL(req.url()).pathname));
        const paths = ['/profile.json', '/llms.txt'];
        for (const route of ['/', '/about.html', '/ask.html']) {
            await page.goto(route);
            for (const path of paths) {
                const link = page.locator('main a[href="' + path + '"]');
                await expect(link).toBeVisible();
                await expect(link).toHaveText(path.endsWith('json') ? 'Profile (JSON)' : 'Portfolio guide (text)');
            }
            await expectTextReady(page);
            if (route === '/ask.html') continue;
            const schema = JSON.parse(await page.locator('script[type="application/ld+json"]').textContent());
            const person = schema['@graph'].find(item => item['@type'] === 'Person');
            expect(person.hasOccupation.name).toBe(person.jobTitle);
            expect(person.knowsAbout).toContain('Software assurance');
            await expect(page.locator('link[rel="alternate"][type="application/json"]'))
                .toHaveAttribute('href', person.subjectOf.url);
        }
        expect(loaded.filter(path => paths.includes(path))).toEqual([]);
        const [data, guide] = await Promise.all(paths.map(path => page.request.get(new URL(path, page.url()).href)));
        expect(data.headers()['content-type']).toMatch(/^application\/json/);
        expect(guide.headers()['content-type']).toMatch(/^text\/plain/);
        const profile = await data.json();
        expect(await guide.text()).toContain(profile.summary);
        const current = profile.experience.find(role => role.current);
        expect(current.highlights.current).toBe(profile.summary);
        expect(current.highlights.reports).toContain('before peer review');
        expect(profile.independentDemos.examples[0].relatedWork.url).toBe(current.url);
        const source = new URL(current.url);
        await page.goto(source.pathname + source.hash);
        await expect(page.locator(source.hash + ' h2')).toHaveText(current.title);
    });

    test('a direct lab visit has a first-screen path to the underlying role or project', async ({ page }) => {
        await page.setViewportSize({ width: 320, height: 568 });
        for (const [lab, section, evidence] of [
            ['verification', '#case', 'Lockheed Martin Space'],
            ['report', '#case', 'Lockheed Martin Space'],
            ['inference', '#case', 'WeOwnNet'],
            ['memory', '#case', 'The Verse'],
            ['simulation', '#case', 'The Verse'],
            ['capacity', '#case', 'I’m researching'],
            ['operations', '#walkthrough', 'I created their connection'],
            ['pruning', '#project', 'Mancala project'],
            ['playground', '#project', 'independent exercise']
        ]) {
            await page.goto('/' + lab + '.html');
            const connection = page.locator('main header a[href="' + section + '"]');
            await expect(connection).toBeInViewport({ ratio: 0.99 });
            await connection.tap();
            const work = page.locator(section);
            await expect(work).toBeInViewport();
            await expect(work).toContainText(evidence);
            await expectTextReady(page);
        }
    });

    test('lab fallbacks explain the decision', async ({ page }) => {
        for (const [lab, selector, clue] of [
            ['telemetry', '#lab-fallback', '117'], ['verification', '#fallback', 'unresolved'],
            ['report', '#fallback', 'approved'], ['inference', '#no-inference', '200'],
            ['memory', '#fallback', 'three-worker'], ['simulation', '#fallback', 'card'],
            ['operations', '#walkthrough', 'evidence']
        ]) {
            await page.goto('/' + lab + '.html');
            await expect(page.locator(selector)).toBeVisible();
            await expect(page.locator(selector)).toContainText(clue, { useInnerText: true });
            await expectTextReady(page);
        }
    });

    test('a shared role carries identity, résumé and contact past the page header', async ({ page }) => {
        await page.setViewportSize({ width: 320, height: 480 });
        await page.goto('/experience.html');
        const active = page.locator('.role-context:visible');
        await expect(active).toHaveCount(0);
        await expectTextReady(page);
        for (const id of ['assurance', 'internship', 'weownnet', 'walkxr', 'hackcu', 'valet', 'detailing']) {
            await page.goto('/experience.html#' + id);
            await expect(active).toHaveCount(1);
            const links = page.locator('#' + id + ' .role-context a');
            await expect(links).toHaveText(['Roman Di Domizio', 'Résumé', 'Contact']);
            for (const link of await links.all()) await expect(link).toBeInViewport({ ratio: 0.99 });
            await expect(links.first()).toHaveAttribute('href', '/about.html');
            await expect(links.nth(1)).toHaveAttribute('download', '');
            await expect(links.nth(1)).toHaveAttribute('href', '/Roman-Di-Domizio-Resume.pdf');
        }
        await expectTextReady(page);
        await active.getByText('Contact').tap();
        await expect(page.locator('#contact-email')).toBeInViewport();
        await expectTextReady(page);
        await page.goBack();
        await expect(page.locator('#detailing .role-context')).toBeInViewport();
        await expectTextReady(page);
        await active.getByText('Roman Di Domizio').tap();
        await expect(page).toHaveURL('/about.html');
        await expectTextReady(page);
    });

    test('the role timeline reaches readable comparisons with proportionate bars', async ({ page }) => {
        await page.goto('/experience.html');
        const roles = page.getByRole('navigation', { name: /My roles/ });
        await roles.locator('a[href="#weownnet"]').press('Enter');
        await expect(page.locator('#weownnet')).toBeInViewport();
        const current = roles.locator('a[href="#assurance"]');
        await expect(current).toHaveAccessibleName(/Lockheed Martin Space · Cyber\s+&\s+AI$/);
        await current.press('Enter');
        await expect(page.locator('#assurance')).toBeInViewport();
        for (const [id, caption, before, unit] of [
            ['verification-time', /366.*including human review/, 30, 'hours'],
            ['scan-time', /two scans in a separate test/, 50, 'minutes']
        ]) {
            const chart = page.locator('#' + id);
            await expect(chart.locator('figcaption')).toHaveText(caption);
            await expect(chart.locator('strong')).toHaveText(['About ' + before + ' ' + unit, '3 ' + unit]);
            const bars = chart.locator('svg rect');
            const start = await bars.first().boundingBox();
            const end = await bars.last().boundingBox();
            expect(start.width).toBeGreaterThan(0);
            expect(end.width).toBeGreaterThan(0);
            expect(Math.abs(end.width - start.width * 3 / before)).toBeLessThan(1);
        }
        await expect(page.locator('.role-duration')).toContainText(/before peer review.*About 2 hours/);
    });
});

test('keyboard skip link, search, Escape, selection and focus return', async ({ page }) => {
    await page.goto('/');
    await page.keyboard.press('Tab');
    const skip = page.locator('a[href="#main"]').first();
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport();
    await expect(skip).toHaveCSS('outline-style', 'solid');
    await page.keyboard.press('Enter');
    await expect(page.locator('main')).toBeFocused();
    const toggle = page.locator('.menu-toggle');
    const query = page.locator('#palette-search');
    for (const text of ['zzzzzzz', 'engineering labs']) {
        await toggle.press('Enter');
        await page.locator('#open-palette').press('Enter');
        await expect(query).toBeFocused();
        await expect(page.locator('dialog a').first()).toBeVisible();
        await query.fill(text);
        if (text === 'zzzzzzz') {
            await expect(page.locator('dialog [role=status]')).toContainText('No matches');
            await page.keyboard.press('Escape');
            await expect(toggle).toBeFocused();
        }
    }
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('dialog a[href="/labs.html"]')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL('/labs.html');
});

test('theme follows the system and persists an explicit override', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    const theme = page.locator('#theme-select');
    const body = page.locator('body');
    const dark = await body.evaluate(el => getComputedStyle(el).backgroundColor);
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(body).not.toHaveCSS('background-color', dark);
    await theme.selectOption('dark');
    await page.reload();
    await expect(theme).toHaveValue('dark');
    await expect(body).toHaveCSS('background-color', dark);
    await theme.selectOption('system');
    await expect(body).not.toHaveCSS('background-color', dark);
});

test('denied storage and clipboard keep email, appearance and manual transfer usable', async ({ page }) => {
    await page.addInitScript(() => {
        for (const name of ['localStorage', 'sessionStorage']) {
            Object.defineProperty(window, name, { get() { throw new DOMException('Blocked', 'SecurityError'); } });
        }
        Object.defineProperty(navigator, 'clipboard', {
            value: { writeText: () => Promise.reject(new DOMException('Blocked', 'NotAllowedError')) }
        });
    });
    await page.goto('/');
    await page.locator('.menu-toggle').click();
    await page.locator('#theme-select').selectOption('light');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await page.keyboard.press('Escape');
    await page.locator('#copy-email').click();
    await expect(page.locator('#copy-result')).toContainText('selected email');
    expect(await page.evaluate(() => getSelection().toString())).toBe(await page.locator('#contact-email').innerText());
    await page.goto('/verification.html');
    await page.locator('#draft-report').click();
    await expect(page.locator('#relay-status')).toContainText('unavailable');
    await expect(page.locator('#save-file')).toBeVisible();
});

test('nested 404, canceled résumé download, retry and legacy redirect', async ({ page, site }) => {
    expect((await page.goto(missing)).status()).toBe(404);
    await expect(page.locator('h1')).toHaveText(/not found/i);
    await page.locator('main a[href="/"]').click();
    const resume = page.locator('.hm-hero .hm-resume');
    site.pauseDownload.add(await resume.getAttribute('href'));
    const [interrupted] = await Promise.all([page.waitForEvent('download'), resume.click()]);
    await interrupted.cancel();
    expect(await interrupted.failure()).toBeTruthy();
    const pdf = await download(resume);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.subarray(-32).toString()).toContain('%%EOF');
    await page.goto('/training.html');
    await expect(page).toHaveURL('/certifications.html');
    await expect(page.locator('main')).toContainText('CompTIA Security+');
});

test('home sections, role bookmarks and the project archive land on visible content', async ({ page }) => {
    for (const [path, ids] of [
        ['/', ['skills', 'explore', 'contact']],
        ['/experience.html', ['assurance', 'internship', 'weownnet', 'walkxr', 'hackcu']],
        ['/projects.html', ['curiosity', 'sugar', 'local-ai', 'mancala']]
    ]) {
        for (const id of ids) {
            await page.goto(path + '#' + id);
            await expect(page.locator('#' + id)).toBeInViewport();
        }
    }
    await expect(page.locator('#mancala')).toHaveJSProperty('open', true);
    await expect(page.locator('#mancala-description')).toBeVisible();
});

test('project cards match the published order and open the right experiments', async ({ page }) => {
    await page.goto('/projects.html');
    const published = JSON.parse(await page.locator('script[type="application/ld+json"]').textContent());
    const projects = published['@graph'].find(item => item['@type'] === 'CollectionPage').mainEntity.itemListElement;
    const names = await page.locator('.study-cards h2').allTextContents();
    expect(projects.map(item => item.name)).toEqual(names);
    await expectTextReady(page);
    await page.locator('#sugar a[href="/playground.html"]').click();
    await expect(page.locator('#price')).toHaveValue('0.00');
    await expectTextReady(page);
    await page.goBack();
    await expectTextReady(page);
    // Link to the canonical lab from the directory of projects. Bookmarks
    // from Labs can still request this exact sample explicitly.
    await page.locator('#curiosity a[href="/telemetry.html"]').click();
    await expect(page.locator('#lab-window')).toHaveValue('3550');
    await expectTextReady(page);
});

test.describe('phone search', () => {
    test.use({ hasTouch: true });
    test('selecting a collapsed project at the current bookmark reopens it and focuses its summary', async ({ page }) => {
        await page.goto('/projects.html#mancala');
        const item = page.locator('#mancala');
        const summary = item.locator('summary');
        await expect(item).toHaveJSProperty('open', true);
        await summary.tap();
        await expect(item).toHaveJSProperty('open', false);
        await page.locator('.menu-toggle').tap();
        await page.locator('#open-palette').tap();
        const query = page.locator('#palette-search');
        await expect(query).toBeFocused();
        // Leave a short viewport for the results, as with an on-screen keyboard.
        await page.setViewportSize({ width: 320, height: 320 });
        await query.fill('Mancala agents');
        const result = page.locator('dialog nav a');
        await expect(result).toBeInViewport({ ratio: 0.9 });
        await result.tap();
        await page.setViewportSize({ width: 320, height: 640 });
        await expect(item).toHaveJSProperty('open', true);
        await expect(summary).toBeFocused();
        await expect(summary).toBeInViewport();
    });
});

test('project video stays idle until playback and pauses on collapse', async ({ page }) => {
    await page.goto('/projects.html#ufo');
    const video = page.locator('#ufo video');
    await expect(video).toBeVisible();
    await expect(video).toHaveJSProperty('paused', true);
    await expect(video).toHaveAttribute('preload', 'none');
    await video.evaluate(async el => { el.muted = true; await el.play(); });
    await expect(video).toHaveJSProperty('paused', false);
    await page.locator('#ufo summary').click();
    await expect(video).toHaveJSProperty('paused', true);
});
