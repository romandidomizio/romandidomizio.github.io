const { test, expect } = require('./site.cjs');
const { writeFileSync } = require('node:fs');

// Per-route ceilings for initial Chromium requests, total KiB and JS KiB.
// Most routes have the same allowance in both layouts. Keep distinct phone
// limits for pages that fetch larger images on desktop. Run the reflow tests
// and inspect payload.json before approving a new route or budget change.
const limits = {
    '/': [16, 201, 17],
    '/404.html': [9, 94, 9],
    '/about.html': [12, 152, 9],
    '/ask.html': [22, 245, 61],
    '/capacity.html': [20, 182, 37],
    '/certifications.html': [13, 144, 9],
    '/curiosity.html': [14, 139, 11],
    '/education.html': [12, 149, 9],
    '/engineering.html': [15, 144, 11],
    '/evidence-change.html': [14, 137, 11],
    '/experience.html': [15, 156, 11],
    '/film.html': [16, 177, 18],
    '/inference.html': [22, 210, 67],
    '/labs.html': [16, 164, 21],
    '/memory.html': [24, 229, 67],
    '/notes.html': [14, 137, 11],
    '/operations.html': [25, 217, 72],
    '/playground.html': [18, 160, 23],
    '/portfolio.html': [14, 179, 32],
    '/privacy.html': [14, 141, 15],
    '/projects.html': [16, 223, 10],
    '/pruning.html': [18, 176, 33],
    '/report.html': [28, 235, 94],
    '/rover-windows.html': [14, 137, 11],
    '/simulation.html': [24, 219, 76],
    '/sugar.html': [14, 137, 11],
    '/telemetry.html': [25, 533, 69],
    '/verification.html': [28, 214, 72]
};
const desktop = {
    '/experience.html': [19, 187, 11],
    '/film.html': [16, 267, 18],
    '/labs.html': [19, 252, 21]
};

// The loopback server sends exact uncompressed Content-Length values. Record
// every request from navigation through the layout and accessibility checks.
function measure(page, route) {
    const rows = new Map();
    page.context().on('request', req => {
        if (req.url().startsWith('http:')) rows.set(req, { path: new URL(req.url()).pathname });
    });
    page.context().on('response', res => {
        const row = rows.get(res.request());
        if (row) row.bytes = Number(res.headers()['content-length']);
    });
    return async () => {
        await expect.poll(() => Array.from(rows.values()).filter(r => !Number.isSafeInteger(r.bytes))
            .map(r => r.path), { message: 'Missing fixture response size' }).toEqual([]);
        const files = Array.from(rows.values());
        const sum = items => items.reduce((total, file) => total + file.bytes, 0);
        const measured = {
            route, width: page.viewportSize().width, requests: files.length,
            bytes: sum(files), js: sum(files.filter(r => /\.m?js$/.test(r.path)))
        };
        writeFileSync(test.info().outputPath('payload.json'), JSON.stringify({ ...measured, files }, null, 2));
        expect(files.some(r => r.path === route && r.bytes > 0), 'Missing document size').toBe(true);
        const accents = files.filter(r => r.path.startsWith('/fonts/roboto-mono-'));
        expect(accents.length, route + ' Roboto Mono requests').toBeLessThanOrEqual(1);
        const cap = (measured.width === 1440 && desktop[route]) || limits[route];
        expect(cap, 'Measure ' + route + ' before setting its budget').toBeDefined();
        const [requests, bodyKiB, scriptKiB] = cap;
        const largest = files.toSorted((a, b) => b.bytes - a.bytes).slice(0, 3)
            .map(file => file.path + ' (' + file.bytes + ' B)').join(', ');
        expect(measured.requests, route + ' initial requests').toBeLessThanOrEqual(requests);
        expect(measured.js, route + ' JS bytes').toBeLessThanOrEqual(scriptKiB * 1024);
        expect(measured.bytes, route + ' body bytes. Largest files ' + largest).toBeLessThanOrEqual(bodyKiB * 1024);
        if (route === '/') {
            const deferred = /^\/(api|data|videos)\/|^\/js\/(ask|assistant|telemetry|rover)(-|\.)|\.(pdf|mp4|webm|vtt)$/i;
            expect(files.filter(r => deferred.test(r.path)),
                'Home should defer lab data, chat, movies and downloads').toEqual([]);
        }
    };
}

module.exports = { measure };
