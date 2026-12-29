const { defineConfig } = require('@playwright/test');
const { realpathSync } = require('node:fs');
const { join, sep } = require('node:path');

if (!process.env.SITE_ROOT || (__dirname + sep).startsWith(realpathSync(process.env.SITE_ROOT) + sep)) {
    throw new Error('Use sh _tools/browser/check.sh to keep test output outside the site.');
}

module.exports = defineConfig({
    testMatch: '*.spec.cjs',
    outputDir: join(__dirname, 'test-results'),
    workers: 1,
    retries: 0,
    forbidOnly: true,
    reporter: 'list',
    timeout: 30_000,
    globalTimeout: process.env.ENGINE === 'chromium' ? 300_000 : 480_000,
    use: {
        browserName: process.env.ENGINE || 'chromium',
        launchOptions: { executablePath: process.env.BROWSER_PATH || undefined },
        locale: 'en-US',
        serviceWorkers: 'block',
        screenshot: 'only-on-failure',
        actionTimeout: 6_000,
        navigationTimeout: 12_000,
        viewport: { width: 390, height: 844 },
        colorScheme: 'dark',
        reducedMotion: 'reduce'
    }
});
