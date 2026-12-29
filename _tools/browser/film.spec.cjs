const { test, expect, download } = require('./site.cjs');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const movie = '/videos/second-look.mp4';

async function expectTextReady(page) {
    // A fast second navigation can cancel the preceding document’s font
    // request in Firefox. Check the actual text layout before leaving it.
    // With scripting disabled, Firefox cannot resolve a page-side promise.
    await expect.poll(() => page.evaluate(() => document.fonts.status)).toBe('loaded');
    const failed = await page.evaluate(() =>
        [...document.fonts].filter(face => face.status === 'error').map(face => face.family));
    expect(failed).toEqual([]);
}

async function expectPoster(page) {
    const group = page.getByRole('group', { name: /A second look.*silent/i });
    const play = group.getByRole('link', { name: /Play.*1:00/i });
    await expect(play).toHaveAttribute('href', movie);
    await play.scrollIntoViewIfNeeded();
    await expect(play).toBeInViewport();
    if (new URL(page.url()).pathname === '/film.html') {
        const embedded = play.locator('video');
        await expect(embedded).toBeVisible();
        await expect(embedded).toHaveAttribute('src', movie);
        await expect(embedded).toHaveAttribute('preload', 'none');
        await expect(embedded).toHaveAttribute('poster', '/img/web/second-look-960.webp');
        const video = await page.locator('script[type="application/ld+json"]').evaluate(node =>
            JSON.parse(node.textContent)['@graph'].find(entry => entry.mainEntity?.['@type'] === 'VideoObject').mainEntity);
        expect(video.thumbnailUrl[0]).toBe('https://romandidomizio.com' + await embedded.getAttribute('poster'));
        expect(video.contentUrl).toBe('https://romandidomizio.com' + movie);
        expect(await embedded.evaluate(video => video.paused && video.readyState === 0)).toBe(true);
    } else {
        await expect(play.getByRole('img', { name: /second look/i })).toBeVisible();
    }
    await expect(group.locator('.film-controls')).toBeHidden();
    await expectTextReady(page);
}

// WebKit can announce a deferred resource before dispatching it. Observe
// GET and HEAD at the loopback server, including caption files and range reads.

test('film and home offer a transcript before any media request', async ({ page, site }) => {
    const media = site.mediaRequests;
    media.length = 0;
    await page.goto('/');
    await expectPoster(page);
    await page.getByRole('link', { name: /Read the transcript/i }).press('Enter');
    await expect(page).toHaveURL('/film.html#transcript');
    await expect(page.locator('#transcript')).toBeInViewport();
    await page.goto('/film.html');
    await expectPoster(page);
    const after = page.getByRole('navigation', { name: 'After the film' });
    await expect(after.getByRole('link', { name: 'Contact' })).toHaveAttribute('href', '/#contact');
    await expect(after.getByRole('link', { name: /Résumé/ })).toHaveAttribute('href', /\.pdf$/);
    await after.getByRole('link', { name: /one-vote change/ }).press('Enter');
    await expect(page.locator('#lab-window')).toHaveValue('4635');
    await expect(page.locator('#lab-cutoff')).toHaveValue('116');
    expect(media, 'Use the poster until the visitor requests media').toEqual([]);
});

test.describe('without JavaScript', () => {
    test.use({ javaScriptEnabled: false });

    test('About, Labs and home retain native links to the film and its readable copy', async ({ page, site }) => {
        const media = site.mediaRequests;
        media.length = 0;
        await page.goto('/');
        await expectPoster(page);
        await page.locator('main a[href="/film.html#transcript"]').click();
        await expect(page.locator('#transcript-heading')).toBeInViewport();
        await expectTextReady(page);
        for (const source of ['/about.html', '/labs.html#watch']) {
            await page.goto(source);
            await expectTextReady(page);
            await page.locator('main a[href="/film.html"]').click();
            await expect(page.getByRole('heading', { level: 1, name: 'A second look' })).toBeVisible();
            await expectPoster(page);
        }
        const link = page.getByRole('link', { name: /Download MP4/ });
        await expect(link).toHaveAttribute('href', movie);
        expect(media, 'No video or captions before a download').toEqual([]);
        const bytes = await download(link);
        expect(bytes.subarray(4, 8).toString()).toBe('ftyp');
        expect(bytes.equals(readFileSync(join(process.env.SITE_ROOT, movie)))).toBe(true);
    });

    test('caption cues cover the minute and the text copy matches the scenes', async ({ page }) => {
        await page.goto('/film.html');
        const vtt = await download(page.getByRole('link', { name: 'Captions (VTT)' }));
        const [header, ...cues] = vtt.toString().trim().split(/\r?\n\r?\n/);
        expect(header).toBe('WEBVTT');
        let end = 0;
        for (const block of cues) {
            const [time, ...lines] = block.split(/\r?\n/);
            const pair = time.split(' --> ').map(value => {
                expect(value).toMatch(/^00:[0-5]\d:[0-5]\d\.\d{3}$/);
                const [, minutes, seconds, ms] = value.split(/[:.]/).map(Number);
                return minutes * 60000 + seconds * 1000 + ms;
            });
            expect(pair).toHaveLength(2);
            expect(pair[0]).toBe(end);
            expect(pair[1]).toBeGreaterThan(end);
            expect(lines.join(' ').trim()).not.toBe('');
            end = pair[1];
        }
        expect(end).toBe(60000);
        const words = vtt.toString().replace(/\s+/g, ' ');
        expect(words).toMatch(/366.*including human review.*fictional.*116.*117.*One labeled event/i);
        await page.locator('a[href="#transcript"]').click();
        const copy = page.getByRole('region', { name: 'Descriptive transcript' });
        await expect(copy).toBeInViewport();
        const text = await download(copy.getByRole('link', { name: /Download transcript/ }));
        const normalize = str => str.split('Credits')[0].replaceAll(' · ', ' | ').replace(/\s+/g, ' ').trim();
        const scenes = normalize((await copy.locator('h3, p').allTextContents()).join(' '));
        expect(scenes).toMatch(/0:00.*including human review.*1:00/);
        expect(normalize(text.toString())).toContain(scenes);
    });
});
