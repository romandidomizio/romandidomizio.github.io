const { test: base, expect } = require('@playwright/test');
const { createReadStream, readFileSync, realpathSync, readdirSync, statSync } = require('node:fs');
const { extname, join, sep } = require('node:path');
const { createServer } = require('node:http');
const { once } = require('node:events');

const root = realpathSync(process.env.SITE_ROOT);
const missing = '/missing/nested/example';
const pages = readdirSync(root).filter(name => name.endsWith('.html') && name !== 'training.html')
    .map(name => name === 'index.html' ? '/' : '/' + name);

const mime = {
    '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
    '.json': 'application/json', '.pdf': 'application/pdf', '.woff2': 'font/woff2',
    '.webp': 'image/webp', '.ico': 'image/x-icon', '.svg': 'image/svg+xml',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
    '.mp4': 'video/mp4', '.webm': 'video/webm', '.vtt': 'text/vtt',
    '.txt': 'text/plain', '.xml': 'application/xml'
};

function asset(path) {
    try {
        const file = decodeURIComponent(path === '/' ? '/index.html' : path);
        if (file.includes('\\') || file.split('/').some(part => /^[._]/.test(part))) return;
        if (!mime[extname(file)]) return;
        const local = join(root, file);
        if (local.startsWith(root + sep) && realpathSync(local) === local && statSync(local).isFile()) return local;
    } catch { return; }
}

const test = base.extend({
    // Native downloads can bypass Playwright request interception. Use a real
    // loopback origin for the static files, including the nested 404 response.
    site: [async ({}, use) => {
        const pauseDownload = new Set();
        const mediaRequests = [];
        const server = createServer((req, res) => {
            const url = req.url.split('?')[0];
            if (/\.(mp4|webm|vtt)$/i.test(url)) mediaRequests.push(url);
            const file = req.method === 'GET' && asset(url);
            const path = file || asset('/404.html');
            if (!path) return res.writeHead(500).end();
            const type = mime[extname(path)];
            const size = statSync(path).size;
            // WebKit seeks near the end of the WebM stream before playback.
            // Honor the single byte ranges requested by native video players.
            const media = type.startsWith('video/');
            const range = media && /^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
            const start = range ? Number(range[1]) : 0;
            const end = range && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
            if (media) res.setHeader('Accept-Ranges', 'bytes');
            if (range) {
                if (start > end) return res.writeHead(416, { 'Content-Range': 'bytes */' + size }).end();
                res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + size);
            }
            res.writeHead(range ? 206 : file ? 200 : 404, {
                'Content-Type': type, 'Content-Length': end - start + 1
            });
            const paused = pauseDownload.delete(url);
            const stream = createReadStream(path, range ? { start, end } : paused ? { end: 4095 } : {});
            if (paused) res.setTimeout(10_000, () => res.destroy());
            res.on('close', () => stream.destroy());
            stream.on('error', () => res.destroy()).pipe(res, { end: !paused });
        });
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        try { await use({ url: 'http://127.0.0.1:' + server.address().port, pauseDownload, mediaRequests }); }
        finally { server.close(); server.closeAllConnections(); }
    }, { scope: 'worker' }],
    baseURL: async ({ site }, use) => use(site.url),
    disconnect: async ({}, use) => use(new Set()),
    delays: async ({}, use) => use(new Map()),
    interrupted: async ({}, use) => use(new Set()),
    goOffline: async ({ context, baseURL, interrupted }, use) => use(async () => {
        // Full Chromium checks the tab icon on fragment navigation even
        // offline. Treat just that connection failure as induced, exactly
        // like the disconnected data fixtures. Application requests still fail.
        interrupted.add(baseURL + '/favicon.svg');
        await context.setOffline(true);
    }),
    page: async ({ page, context, baseURL, disconnect, delays, interrupted }, use) => {
        const errors = [];
        await context.route('**/*', async route => {
            const req = route.request();
            const url = new URL(req.url());
            if (url.origin !== baseURL || req.method() !== 'GET') {
                errors.push('Unexpected request: ' + req.resourceType());
                return route.abort();
            }
            if (disconnect.delete(url.pathname)) {
                interrupted.add(url.href);
                return route.abort('internetdisconnected');
            }
            if (delays.has(url.pathname)) {
                const wait = delays.get(url.pathname);
                delays.delete(url.pathname);
                await wait;
            }
            return route.continue();
        });
        context.on('response', response => {
            const path = new URL(response.url()).pathname;
            if (response.status() >= 400 && path !== missing) errors.push(response.status() + ' ' + path);
        });
        await context.routeWebSocket('**/*', socket => {
            errors.push('Unexpected WebSocket');
            socket.close();
        });
        context.on('weberror', event => errors.push(event.error().message));
        context.on('console', msg => {
            if (msg.type() !== 'error') return;
            if (msg.location().url === baseURL + missing && msg.text().includes('404')) return;
            if (interrupted.has(msg.location().url) && /ERR_INTERNET_DISCONNECTED/.test(msg.text())) return;
            const where = msg.location().url.startsWith(baseURL + '/') ? new URL(msg.location().url).pathname : '';
            errors.push((where ? where + ' ' : '') + msg.text());
        });
        await context.addInitScript(() => {
            document.addEventListener('securitypolicyviolation', event => {
                console.error('Blocked by ' + event.violatedDirective);
            });
        });
        await use(page);
        expect([...disconnect], 'Expected interrupted requests').toEqual([]);
        expect([...delays.keys()], 'Expected delayed requests').toEqual([]);
        expect(errors, 'Unexpected network, CSP or JavaScript errors').toEqual([]);
    }
});

async function expectTextReady(page) {
    // A fast second navigation can cancel the preceding document’s font
    // request in Firefox. Check the actual text layout before leaving it.
    // With scripting disabled, Firefox cannot resolve a page-side promise.
    await expect.poll(() => page.evaluate(() => document.fonts.status)).toBe('loaded');
    const failed = await page.evaluate(() =>
        [...document.fonts].filter(face => face.status === 'error').map(face => face.family));
    expect(failed).toEqual([]);
}

async function download(control) {
    const [file] = await Promise.all([control.page().waitForEvent('download'), control.click()]);
    expect(await file.failure()).toBeNull();
    return readFileSync(await file.path());
}

async function upload(field, buffer) {
    await field.setInputFiles({ name: 'review.json', mimeType: 'application/json', buffer: Buffer.from(buffer) });
}

module.exports = { test, expect, missing, pages, download, upload, expectTextReady };
