const { test, expect, download, expectTextReady } = require('./site.cjs');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const movie = '/videos/engineering-overview.mp4';

async function expectPoster(page) {
    const group = page.getByRole('group', { name: /Engineering overview.*narrated/i });
    const play = group.getByRole('link', { name: /Play.*1:00/i });
    await expect(play).toHaveAttribute('href', movie);
    await play.scrollIntoViewIfNeeded();
    await expect(play).toBeInViewport();
    if (new URL(page.url()).pathname === '/film.html') {
        const embedded = play.locator('video');
        await expect(embedded).toBeVisible();
        await expect(embedded).toHaveAttribute('src', movie);
        await expect(embedded).toHaveAttribute('preload', 'none');
        await expect(embedded).toHaveAttribute('poster', '/img/web/engineering-overview-960.webp');
        const video = await page.locator('script[type="application/ld+json"]').evaluate(node =>
            JSON.parse(node.textContent)['@graph'].find(entry => entry.mainEntity?.['@type'] === 'VideoObject').mainEntity);
        expect(video.uploadDate).toBe('2026-12-30T05:55:07Z');
        expect(video.caption.contentUrl).toBe('https://romandidomizio.com/videos/engineering-overview.vtt');
        expect(video.transcript).toBe((await page.locator('.film-speech').allTextContents()).join(' '));
        expect(video.thumbnailUrl[0]).toBe('https://romandidomizio.com' + await embedded.getAttribute('poster'));
        expect(video.contentUrl).toBe('https://romandidomizio.com' + movie);
        expect(await embedded.evaluate(video => !video.muted && video.paused && video.readyState === 0)).toBe(true);
    } else {
        await expect(play.getByRole('img', { name: /engineering overview/i })).toBeVisible();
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
    await expectTextReady(page);
    await page.goto('/film.html');
    await expectPoster(page);
    const after = page.getByRole('navigation', { name: 'After the film' });
    await expect(after.getByRole('link', { name: 'Contact' })).toHaveAttribute('href', '/#contact');
    await expect(after.getByRole('link', { name: /Résumé/ })).toHaveAttribute('href', /\.pdf$/);
    await after.getByRole('link', { name: /Explore my current work/ }).press('Enter');
    await expect(page).toHaveURL('/experience.html#assurance');
    await expect(page.locator('#assurance h2')).toBeInViewport();
    await expectTextReady(page);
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
            await expect(page.getByRole('heading', { level: 1, name: 'Engineering overview' })).toBeVisible();
            await expectPoster(page);
        }
        const link = page.getByRole('link', { name: /Download MP4/ });
        await expect(link).toHaveAttribute('href', movie);
        expect(media, 'No video or captions before a download').toEqual([]);
        const bytes = await download(link);
        expect(bytes.subarray(4, 8).toString()).toBe('ftyp');
        expect(bytes.equals(readFileSync(join(process.env.SITE_ROOT, movie)))).toBe(true);
    });

    test('cues cover the narration and the text copy describes every chapter', async ({ page }) => {
        await page.goto('/film.html');
        const vtt = await download(page.getByRole('link', { name: 'Captions (VTT)' }));
        const [header, ...cues] = vtt.toString().trim().split(/\r?\n\r?\n/);
        expect(header).toBe('WEBVTT');
        const narration = [];
        expect(cues).toHaveLength(18);
        let end = 0;
        for (const block of cues) {
            const [time, ...lines] = block.split(/\r?\n/);
            const pair = time.split(' --> ').map(value => {
                expect(value).toMatch(/^00:[0-5]\d:[0-5]\d\.\d{3}$/);
                const [, minutes, seconds, ms] = value.split(/[:.]/).map(Number);
                return minutes * 60000 + seconds * 1000 + ms;
            });
            expect(pair).toHaveLength(2);
            expect(pair[0]).toBeGreaterThanOrEqual(end);
            expect(pair[0] - end).toBeLessThan(600);
            expect(pair[1]).toBeGreaterThan(end);
            expect(lines.join(' ').trim()).not.toBe('');
            narration.push(...lines);
            end = pair[1];
        }
        expect(end).toBeGreaterThan(58000);
        expect(end).toBeLessThanOrEqual(60000);
        expect(narration.join(' ')).toMatch(/366.*including human review.*AI agents.*WeOwnNet.*HackCU.*CompTIA.*NASA/);
        expect((await page.locator('.film-speech').allTextContents()).join(' ')).toBe(narration.join(' '));
        await page.locator('a[href="#transcript"]').click();
        const copy = page.getByRole('region', { name: 'Descriptive transcript' });
        await expect(copy).toBeInViewport();
        const text = await download(copy.getByRole('link', { name: /Download transcript/ }));
        const normalize = str => str.split('Credits')[0].replaceAll(' · ', ' | ').replace(/\s+/g, ' ').trim();
        const scenes = normalize((await copy.locator('h3, p').allTextContents()).join(' '));
        expect(scenes).toMatch(/0:00.*including human review.*before peer review.*fictional.*one labeled event.*1:00/);
        expect(normalize(text.toString())).toContain(scenes);
    });
});

test('the player starts with sound and keeps keyboard playback, captions and volume independent', async ({ page, site }) => {
    site.mediaRequests.length = 0;
    await page.goto('/#film');
    const group = page.locator('.film-player');
    await group.getByRole('link', { name: /Play/ }).press('Enter');
    const movie = group.locator('video');
    const play = group.locator('[data-film-play]');
    const cc = group.getByRole('button', { name: 'Captions' });
    const captions = group.locator('.film-captions');
    await expect(play).toBeFocused();
    await expect(play).toHaveText('Pause');
    await expect(movie).toHaveJSProperty('muted', false);
    await expect.poll(() => movie.evaluate(v => v.currentTime)).toBeGreaterThan(0.1);
    await play.press('Space');
    await expect(movie).toHaveJSProperty('paused', true);
    await expect.poll(() => movie.evaluate(v => v.textTracks[0]?.cues?.length)).toBe(18);
    expect(site.mediaRequests.some(path => path.endsWith('.vtt'))).toBe(true);
    const duration = await movie.evaluate(v => v.duration);
    expect(Math.abs(duration - 60)).toBeLessThan(0.05);
    const seek = group.getByRole('slider', { name: 'Position in the film' });
    await seek.press('Home');
    await seek.press('ArrowRight');
    await expect(seek).toHaveValue('1');
    await expect(captions).toHaveText('At Lockheed Martin Space,');
    const mute = group.locator('[data-film-mute]');
    await mute.press('Enter');
    await expect(movie).toHaveJSProperty('muted', true);
    await expect(mute).toHaveText('Unmute');
    await cc.press('Enter');
    await expect(cc).toHaveAttribute('aria-pressed', 'false');
    await expect(captions).toBeHidden();
    await mute.press('Space');
    await expect(movie).toHaveJSProperty('muted', false);
    const level = group.locator('[data-film-volume]');
    if (await level.isVisible()) {
        await level.press('End');
        await level.press('ArrowLeft');
        await expect(level).toHaveValue('99');
        await level.press('Home');
        await expect(movie).toHaveJSProperty('muted', true);
        await mute.press('Space');
        await expect(level).toHaveValue('99');
    }
    await cc.press('Enter');
    await expect(captions).toHaveText('At Lockheed Martin Space,');
    await seek.press('End');
    await expect(play).toHaveText('Replay');
    await play.press('Enter');
    await expect(play).toHaveText('Pause');
    await expect.poll(() => movie.evaluate(v => v.currentTime)).toBeLessThan(5);
    // A late end event used to pause WebKit at zero after the label changed.
    await expect.poll(() => movie.evaluate(v => !v.paused && v.currentTime > 0.1 && v.currentTime < 5)).toBe(true);
    await play.press('Enter');
});

test('desktop End holds the final frame and leaves the keyboard free to seek back or replay', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/film.html');
    const group = page.locator('.film-player');
    await group.getByRole('link', { name: /Play/ }).press('Enter');
    const video = group.locator('video');
    const play = group.locator('[data-film-play]');
    const seek = group.getByRole('slider', { name: 'Position in the film' });
    await expect.poll(() => video.evaluate(v => v.currentTime)).toBeGreaterThan(0.1);
    await seek.press('End');
    await expect(play).toHaveText('Replay');
    await expect.poll(() => video.evaluate(v => v.paused && !v.seeking &&
        v.currentTime >= 59.96 && v.currentTime < v.duration)).toBe(true);
    await expect(seek).toHaveAttribute('aria-valuetext', '60 seconds of 60');
    await expect(group.locator('[data-film-clock]')).toHaveText('1:00 / 1:00');
    await seek.press('ArrowLeft');
    await expect(seek).toHaveValue('59');
    await expect(play).toHaveText('Play');
    await play.press('Enter');
    await expect.poll(() => video.evaluate(v => v.ended)).toBe(true);
    await expect(play).toHaveText('Replay');
    await play.press('Enter');
    await expect.poll(() => video.evaluate(v => !v.paused && v.currentTime > 0.1 && v.currentTime < 5)).toBe(true);
    await play.press('Enter');
});

test('chapter links start at the selected topic with an unobstructed picture', async ({ page, site }) => {
    site.mediaRequests.length = 0;
    await page.goto('/film.html#transcript');
    const chapter = page.getByRole('button', { name: 'Play from 0:24' });
    await expect(chapter).toBeVisible();
    expect(site.mediaRequests).toEqual([]);
    await chapter.press('Enter');
    const player = page.locator('.film-player');
    const play = player.locator('[data-film-play]');
    const video = player.locator('video');
    await expect(play).toBeFocused();
    await expect(play).toHaveText('Pause');
    await expect.poll(() => video.evaluate(v => v.currentTime)).toBeGreaterThan(24.1);
    await play.press('Space');
    await expect(player.locator('.film-captions')).toHaveText(/WeOwnNet|Kubernetes/);
    await page.getByRole('button', { name: 'Play from 0:10' }).press('Enter');
    await expect.poll(() => video.evaluate(v => v.currentTime)).toBeLessThan(16);
    await expect(play).toHaveText('Pause');
    // The chapter starts just before the narrator. Let the first cue begin.
    await expect(player.locator('.film-captions')).toHaveText(/366 rules|about 30 hours/);
    await play.press('Space');
    await expect(video).toHaveJSProperty('paused', true);
    for (const width of [320, 390, 520, 768, 1024, 1440]) {
        await page.setViewportSize({ width, height: 780 });
        expect(await player.evaluate(group => {
            const rect = el => el.getBoundingClientRect();
            const movie = rect(group.querySelector('video'));
            const cues = rect(group.querySelector('.film-captions'));
            const controls = [...group.querySelectorAll('.film-controls :is(button, input)')].filter(el => el.offsetWidth);
            const label = group.querySelector('.film-volume span:has(+ input:not([hidden]))');
            const volumeFits = !label || rect(label).height <= parseFloat(getComputedStyle(label).lineHeight) + 1;
            return volumeFits && movie.bottom <= cues.top + 1 &&
                document.documentElement.scrollWidth <= innerWidth &&
                controls.every(el => rect(el).left >= rect(group).left && rect(el).right <= rect(group).right &&
                    rect(el).height >= 43 && rect(el).width >= 24 &&
                    rect(el).top >= cues.bottom - 1 && el.scrollWidth <= el.clientWidth + 1);
        }), 'Controls at ' + width + 'px').toBe(true);
    }
    await expect(video).toHaveCount(1);
});

test('a failed caption request leaves the transcript, pause and sound controls available', async ({ page, disconnect }) => {
    disconnect.add('/videos/engineering-overview.vtt');
    await page.goto('/film.html');
    const group = page.locator('.film-player');
    await group.getByRole('link', { name: /Play/ }).press('Enter');
    await expect(group.locator('.film-message')).toContainText('Captions unavailable');
    await expect(group.locator('[data-film-cc]')).toBeHidden();
    await expect(group.locator('[data-film-play]')).toHaveText('Pause');
    await group.locator('[data-film-mute]').press('Enter');
    await expect(group.locator('video')).toHaveJSProperty('muted', true);
    await group.locator('[data-film-play]').press('Enter');
    await expect(group.locator('video')).toHaveJSProperty('paused', true);
    await page.locator('a[href="#transcript"]').press('Enter');
    await expect(page.locator('#transcript-heading')).toBeInViewport();
});
