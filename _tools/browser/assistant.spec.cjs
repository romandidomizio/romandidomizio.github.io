const { test, expect } = require('./site.cjs');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { createHash } = require('node:crypto');

async function submit(page, text) {
    await page.locator('#message').fill(text);
    await page.locator('#submit').press('Enter');
    await expect(page.locator('#answer')).toBeFocused();
    await expect(page.locator('#answer-source')).toContainText('Local');
}

test('each question starter opens local evidence for the right work and role', async ({ page }) => {
    await page.goto('/ask.html');
    const buttons = page.locator('#starters button');
    const cases = [
        ['What does Roman review at Lockheed Martin Space?', 'assurance',
            /assesses the security of satellite ground software.*Python and AI tools/],
        ['How does he use AI to check assessment reports?', 'assurance',
            /Python pipeline.*source records.*two hours before peer review/],
        ['What did he operate on Kubernetes?', 'weownnet', /helped deploy and operate.*DigitalOcean Kubernetes/],
        ['How did he test storyboards at The Verse?', 'walkxr', /simulator.*storyboard tests.*about 90%/]
    ];
    await expect(buttons).toHaveText(cases.map(([question]) => question));
    const items = page.locator('#answer-body .answer-item');
    for (const [question, role, pattern] of cases) {
        await page.getByRole('button', { name: question, exact: true }).press('Enter');
        await expect(page.locator('#answer')).toBeFocused();
        await expect(page.locator('#answer-source')).toHaveText('Local evidence search');
        await expect(items.first().locator('p')).toHaveText(pattern);
        await expect(items.first().locator('a.citation')).toHaveAttribute('href', '/experience.html#' + role);
        if (question === cases[0][0]) {
            await expect(items.nth(1)).toContainText('4,000+ STIG checks');
            await expect(items.nth(2)).toContainText('two hours before peer review');
            await expect(page.locator('#answer-body')).not.toContainText('six-person');
        }
        await page.locator('#again').click();
    }
    await page.locator('#direct a[href="/experience.html#walkxr"]').click();
    await expect(page.locator('#walkxr')).toContainText('storyboard');
});

test('ask about three different timings, follow their evidence and recover from a lost index', async ({ page, disconnect }) => {
    disconnect.add('/data/evidence.json');
    await page.goto('/ask.html');
    await page.locator('#retry-load').click();
    const first = page.locator('#answer-body .answer-item').first();
    for (const [question, scope] of [
        ['How much faster was the Lockheed scan?', /50 minutes to 3 minutes/],
        ['How long did verification take?', /366 STIG rules.*30 hours to 3 hours, including human review/],
        ['What took 2 hours?', /two hours before peer review/]
    ]) {
        await submit(page, question);
        await expect(first.locator('p')).toHaveText(scope);
        await expect(first.locator('a.citation')).toHaveAttribute('href', '/experience.html#assurance');
        await page.locator('#again').click();
        await expect(page.locator('#message')).toBeFocused();
    }
    await submit(page, 'How many direct reports did Roman have at Lockheed?');
    await expect(page.locator('#answer-title')).toHaveText('An open question');
    await expect(page.locator('#answer-body')).toContainText('formal people management');
    await expect(first).toHaveCount(0);
    await page.locator('#again').click();
    await submit(page, 'Did NASA use his rover model?');
    await expect(page.locator('#answer-title')).toHaveText('An open question');
    await expect(first).toHaveCount(0);
    await page.locator('#recent summary').click();
    const previous = page.locator('#recent-list');
    await expect(previous.getByRole('button')).toHaveText([
        '1 · Open question', '2 · Report generation', '3 · Verifying 366 rules', '4 · Scan comparison'
    ]);
    await previous.getByRole('button', { name: /Report generation/ }).click();
    await expect(first).toContainText('before peer review');
    await first.locator('a.citation').click();
    await expect(page.locator('#assurance')).toContainText('366');
    // Let the destination finish using its local fonts before leaving it.
    await page.evaluate(() => document.fonts.ready);
    await page.goBack();
    await expect(page.locator('#submit')).toBeVisible();
    await expect(page.locator('#recent')).toBeHidden();
    await expect(page.locator('#message')).toHaveValue('');
});

test('the rover question, cutoff and unsupported percentage stay on the right evidence', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 600 });
    await page.goto('/ask.html');
    const body = page.locator('#answer-body');
    await submit(page, 'What is P‑10?');
    await expect(body).toContainText('power channel');
    await expect(body.locator('a.citation')).toHaveAttribute('href', '/curiosity.html');
    await page.locator('#again').click();
    await submit(page, 'Did P10 reach 95%?');
    await expect(page.locator('#answer-title')).toHaveText('An open question');
    await expect(body).not.toContainText('WeOwnNet');
    await page.locator('#again').click();
    await submit(page, 'How did one vote change the P-10 review?');
    await expect(body).toContainText('116 of 200 trees voted to alert');
    await body.locator('a.citation').click();
    await expect(page.locator('#walkthrough')).toContainText('116 of 200 trees vote to alert');
    await expect(page.locator('#walkthrough')).toContainText('one labeled event');
});

test('job gaps keep independent priorities and the comparison stays in this document', async ({ page }) => {
    const urls = [];
    page.on('request', request => urls.push(request.url()));
    await page.goto('/ask.html?mode=job');
    const counter = page.locator('#counter');
    await expect(counter).toHaveText('0 / 6,000');
    await page.locator('#message').fill('a'.repeat(1001));
    await expect(counter).toHaveText('1,001 / 6,000');
    const marker = 'SampleListingAlpha';
    await submit(page, marker + '\nRequired: Go, CISSP\nPreferred: Rust, PMP\nOptional: Golang');
    const rows = page.locator('#job-detail .job-row');
    for (const [word, status] of [['Go', 'Clarify'], ['Rust', 'Preferred'], ['CISSP', 'Required'], ['PMP', 'Preferred']]) {
        const row = rows.filter({ has: page.locator('.source-text', { hasText: new RegExp('\\b' + word + '\\b') }) });
        await expect(row.locator('p.lab-warn')).toContainText(status);
        if (word === 'CISSP' || word === 'PMP') {
            await expect(row.locator('a')).toHaveAttribute('href', '/certifications.html');
        }
    }
    await page.locator('[data-view=interview]').click();
    await expect(page.locator('#job-detail h3')).toHaveText('Interview questions');
    await page.locator('#clear').click();
    await expect(page.locator('#message')).toHaveValue('');
    await expect(page.locator('#answer-body')).toBeEmpty();
    await expect(page.locator('#recent-list')).toBeEmpty();
    expect(urls.join(' ')).not.toContain(marker);
    expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, location.href, history.state])))
        .not.toContain(marker);
});

test('editing a scenario retires the old action and distinguishes a cutoff from a position', async ({ page }) => {
    await page.goto('/ask.html?mode=scenario');
    await submit(page, 'Compare a rover alert with two votes');
    const first = page.locator('#answer-body li').first();
    await expect(first).toHaveText('Your run · Window starting at 4,635 · cutoff of 2 votes');
    const message = page.locator('#message');
    await message.fill('Use a 3,550-vote threshold for the rover');
    await expect(page.getByRole('button', { name: 'Open preview' })).toHaveCount(0);
    await page.locator('#submit').press('Enter');
    await expect(message).toBeFocused();
    await expect(message).toHaveAttribute('aria-invalid', 'true');
    await expect(page.locator('#notice')).toContainText('1 to 200');
    await expect(page.locator('#answer')).toBeHidden();
    expect(await page.evaluate(() => sessionStorage.getItem('mission-preview-v1'))).toBeNull();
    await submit(page, 'Compare using two votes at 3,550');
    await expect(first).toHaveText('Your run · Window starting at 3,550 · cutoff of 2 votes');
    await submit(page, 'Compare a single worker using shared memory');
    await expect(first).toHaveText('Your run · 1 worker requested · shared notes');
    await submit(page, 'Use a cutoff of one vote at P10 window 3,550');
    await expect(first).toHaveText('Your run · Window starting at 3,550 · cutoff of 1 vote');
    await page.getByRole('button', { name: 'Open preview' }).click();
    await expect(page.locator('#preview')).toContainText('Start 3,550 · Cutoff of 1 vote');
    await expect(page.locator('#advance')).toBeEnabled();
});

test('a request becomes a one-use scenario preview and the URL contains only the preset', async ({ page }) => {
    await page.goto('/ask.html?mode=scenario');
    const marker = 'SampleMissionAlpha';
    await submit(page, marker + ' try the rover alert at sample 4,635 with 117 votes.');
    await expect(page.locator('#answer-body li').first()).toContainText('117 votes');
    await page.getByRole('button', { name: 'Open preview' }).click();
    await expect(page.locator('#progress')).toContainText('Assistant proposal');
    await expect(page).toHaveURL(/\/operations\.html\?mission=rover$/);
    expect(await page.evaluate(() => sessionStorage.getItem('mission-preview-v1'))).toBeNull();
    expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, history.state])))
        .not.toContain(marker);
    await expect(page.locator('#advance')).toBeEnabled();
    await page.goto('/operations.html?mission=rover&from=assistant');
    await expect(page.locator('#progress')).toContainText('No current proposal');
    await expect(page).toHaveURL(/\/operations\.html\?mission=rover$/);
});

for (const [params, needed, unrelated] of [
    ['', 'evidence', ['job-match', 'requirements', 'scenarios', 'lab-catalog']],
    ['?mode=job', 'job-match', ['plan-request', 'scenarios', 'lab-catalog']],
    ['?mode=scenario', 'plan-request', ['job-match', 'requirements']]
]) {
    test('load just the selected assistant tools for ' + needed, async ({ page }) => {
        const scripts = new Set();
        const versions = [];
        page.on('request', request => {
            const url = new URL(request.url());
            scripts.add(url.pathname);
            if (/^\/js\/(?:ask|evidence|requirements|job-match|ask-job|plan-request|ask-scenario)\.js$/.test(url.pathname)) {
                versions.push([url.pathname, url.search]);
            }
        });
        await page.goto('/ask.html' + params);
        await expect(page.locator('#message')).toBeVisible();
        const dependencies = needed === 'job-match' ? ['requirements', 'job-match', 'ask-job'] :
            needed === 'plan-request' ? ['plan-request', 'ask-scenario'] : [];
        const expected = ['ask', 'evidence', ...dependencies].map(name => {
            const file = '/js/' + name + '.js';
            const bytes = readFileSync(join(process.env.SITE_ROOT, file));
            return [file, '?v=' + createHash('sha256').update(bytes).digest('hex').slice(0, 12)];
        });
        expect(versions.sort()).toEqual(expected.sort());
        expect(scripts.has('/js/' + needed + '.js')).toBe(true);
        expect(scripts.has('/js/research-integrity.js')).toBe(false);
        expect(scripts.has('/js/assistant-http.js')).toBe(false);
        for (const name of unrelated) expect(scripts.has('/js/' + name + '.js')).toBe(false);
    });
}

test('a lost job module provides a working reload and direct sources', async ({ page, disconnect }) => {
    disconnect.add('/js/ask-job.js');
    await page.goto('/ask.html?mode=job');
    await expect(page.locator('#direct')).toBeVisible();
    await expect(page.locator('#assistant')).toBeHidden();
    await page.getByRole('button', { name: 'Reload this page' }).click();
    await expect(page.locator('#message')).toBeVisible();
    await expect(page.locator('#submit')).toHaveText('Compare locally');
});

test('a separate AWS requirement does not erase the DigitalOcean platform work', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 760 });
    await page.goto('/ask.html?mode=job');
    const rows = page.locator('#job-detail .job-row');
    const row = name => rows.filter({ has: page.getByRole('heading', { name, exact: true }) });
    for (const separator of [',', ';']) {
        await submit(page, 'Platform Engineer\nRequired: Experience operating production Kubernetes clusters ' +
            'on DigitalOcean' + separator + ' shipping Python services, and maintaining Terraform infrastructure on AWS.\n' +
            'Preferred: Experience with PostgreSQL and Helm.');
        await expect(row('Kubernetes')).toContainText('Required · Direct evidence');
        await expect(row('Kubernetes').locator('a').first()).toHaveAttribute('href', '/experience.html#weownnet');
        await expect(row('DigitalOcean')).toContainText('Required · Direct evidence');
        await expect(row('AWS')).toContainText('Required · Adjacent experience');
        await expect(row('Helm')).toContainText('Preferred · Direct evidence');
        await page.locator('#again').click();
    }
    await submit(page, 'Required: operate Kubernetes on DigitalOcean and AWS');
    await expect(row('Kubernetes')).toContainText('Required · Adjacent experience');
    await page.locator('#again').click();
    await submit(page, 'Required: deploy on Azure using Docker and Kubernetes. Preferred: formal engineering manager experience.');
    await expect(rows).toHaveCount(4);
    await expect(rows.filter({ hasText: 'Direct evidence' })).toHaveCount(0);
    await expect(row('Kubernetes')).toContainText('Required · Adjacent experience');
    await expect(row('Formal people management')).toContainText('Preferred · Adjacent experience');
    await expect(row('Formal people management')).toContainText('Direct reports');
});

test('software assurance roles lead with assessments and separate credentials', async ({ page }) => {
    await page.goto('/ask.html?mode=job');
    await submit(page, 'Software Assurance Engineer\nRequired: leadership, Python and security assessments\nPreferred: RMF, CISSP');
    const result = page.locator('#answer-body');
    await expect(result).toContainText('4,000+ STIG checks and static application security testing');
    const rows = page.locator('#job-detail .job-row');
    await expect(rows.filter({ hasText: 'Software security and assurance' })).toContainText('Required · Direct evidence');
    await page.locator('[data-view=ramp]').click();
    await expect(rows.filter({ hasText: 'Compliance frameworks' })).toContainText('Preferred · Adjacent experience');
    await expect(rows.filter({ hasText: 'CISSP' })).toContainText('Evidence gap');
    await page.locator('#again').click();
    await submit(page, 'Software Engineer');
    await expect(result).toContainText('Python pipeline');
});

test('a technical skill does not satisfy a publication or certification request', async ({ page }) => {
    await page.goto('/ask.html?mode=job');
    await submit(page, 'Required: Python and published papers on AI\nCertified Scrum Master preferred');
    const rows = page.locator('#job-detail .job-row');
    await expect(rows.filter({ hasText: 'Direct evidence' })).toHaveCount(1);
    await expect(rows.filter({ hasText: 'Direct evidence' }).locator('h4')).toHaveText('Python');
    await page.locator('[data-view=ramp]').click();
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0).locator('.lab-warn')).toHaveText('Required · Evidence gap');
    await expect(rows.nth(0).locator('h4')).toHaveText('Research publications');
    await expect(rows.nth(1).locator('.lab-warn')).toHaveText('Preferred · Evidence gap');
    await expect(rows.nth(1).locator('a')).toHaveAttribute('href', '/certifications.html');
    await page.locator('#again').click();
    await submit(page, 'Required: embedded C development on ARM microcontrollers with FreeRTOS.');
    await page.locator('[data-view=strong]').click();
    await expect(rows).toHaveCount(0);
    await expect(page.locator('#answer-body')).toContainText('embedded');
    await page.goto('/ask.html');
    await submit(page, 'Did Roman publish a research paper with NASA?');
    await expect(page.locator('#answer-title')).toHaveText('An open question');
    await expect(page.locator('#answer-body')).toContainText('publication');
});

test('the bachelor’s alternative cites education without claiming a graduate degree', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/ask.html?mode=job');
    const detail = page.locator('#answer-body');
    await submit(page, 'Required: a B.S. or M.S. in computer science');
    const row = detail.locator('.job-row');
    await expect(row).toHaveCount(1);
    await expect(row).toContainText('Required · Direct evidence');
    await expect(row).toContainText('bachelor’s option only');
    await expect(row).toContainText('A graduate degree is not documented');
    const source = row.locator('a');
    await expect(source).toHaveAttribute('href', '/education.html');
    await expect(source).toHaveAccessibleName(/opens in a new tab/);
    const arrow = source.locator('.ask-source-arrow[aria-hidden=true]');
    await expect(arrow).toHaveText('↑');
    await expect(arrow).toHaveCSS('rotate', '45deg');
    await page.locator('#again').click();
    await submit(page, 'Required: a master’s degree in computer science');
    await expect(row).toContainText('Required · Evidence gap');
    await expect(row).not.toContainText('Direct evidence');
    await expect(row).toContainText('A graduate degree is not documented');
});

test('the comparison separates language evidence from delivery on specialized platforms', async ({ page }) => {
    await page.goto('/ask.html?mode=job');
    const rows = page.locator('.job-row');
    await submit(page, 'Required: C and C++ for avionics');
    await expect(rows).toHaveCount(3);
    await expect(rows.filter({ hasText: 'Adjacent experience' })).toHaveCount(3);
    await expect(page.locator('#answer-body')).toContainText('embedded hardware is unverified');
    await page.locator('#again').click();
    await submit(page, 'Required: C++ and C for avionics, Python preferred');
    await expect(rows.filter({ hasText: 'Required · Adjacent experience' })).toHaveCount(3);
    await expect(rows.filter({ hasText: 'Preferred · Direct evidence' })).toContainText('Python');
    await page.locator('#again').click();
    await submit(page, 'Required: GCP infrastructure engineer');
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText('Adjacent experience');
    await expect(page.locator('#answer-body')).toContainText('DigitalOcean');
    await page.locator('[data-view="strong"]').click();
    await expect(rows).toHaveCount(0);
    await page.locator('[data-view="ramp"]').click();
    await expect(rows).toHaveCount(1);
});

test('opening a source keeps the job comparison in memory without retaining the posting', async ({ page, context }) => {
    const text = 'SampleRoleFoxtrot\nRequired: Python and a CS degree\nPreferred: Terraform';
    await page.goto('/ask.html?mode=job');
    await submit(page, text);
    const detail = page.locator('#answer-body');
    const links = detail.locator('a');
    await expect(links.first()).toHaveAccessibleName(/opens in a new tab/);
    expect(await links.evaluateAll(items => items.every(a =>
        a.target === '_blank' && a.relList.contains('noopener') && a.relList.contains('noreferrer')))).toBe(true);
    const titles = detail.locator('.job-row h4');
    const expected = ['Python', 'Bachelor’s degree', 'Review this wording', 'Infrastructure as code'];
    await expect(titles).toHaveText(expected);
    const source = context.waitForEvent('page');
    await links.first().click();
    const tab = await source;
    await expect(tab.locator('#assurance')).toContainText('366');
    expect(await tab.evaluate(() => [window.opener === null, document.referrer])).toEqual([true, '']);
    await tab.close();
    await expect(page.locator('#message')).toHaveValue(text);
    await expect(titles).toHaveText(expected);
    expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage, location.href, history.state])))
        .not.toContain('SampleRoleFoxtrot');
    await page.locator('#clear').click();
    await expect(detail).toBeEmpty();
});

test('job matching separates planning work from a tool preference and qualifies combined claims', async ({ page }) => {
    await page.goto('/ask.html?mode=job');
    const rows = page.locator('#job-detail .job-row');
    const row = title => rows.filter({ has: page.getByRole('heading', { name: title, exact: true }) });
    await submit(page, 'Required: write epics, user stories, and acceptance criteria. Preferred: Jira.');
    await expect(rows).toHaveCount(4);
    for (const title of ['Writing epics', 'User stories', 'Acceptance criteria']) {
        await expect(row(title)).toContainText('Required · Direct evidence');
        await expect(row(title).locator('.citation')).toHaveAttribute('href', '/experience.html#walkxr');
    }
    await expect(row('Jira')).toContainText('Preferred · Direct evidence');
    await page.locator('#again').click();
    await submit(page, 'Write epics, user stories and acceptance criteria in Jira.');
    await expect(rows).toHaveCount(3);
    await expect(rows.filter({ hasText: 'Adjacent experience' })).toHaveCount(3);
    await expect(row('Acceptance criteria with Jira')).toContainText('do not identify the tool');
});

test('sample jobs distinguish verified work, transferable experience and open requirements', async ({ page }) => {
    await page.goto('/ask.html?mode=job');
    const rows = page.locator('#job-detail .job-row');
    const sample = name => page.locator('#starters').getByRole('button', { name, exact: true }).click();
    const row = title => rows.filter({ has: page.getByRole('heading', { name: title, exact: true }) });
    await sample('Software Security Engineer');
    await expect(rows.locator('p.lab-warn')).toHaveCount(0);
    await expect(rows.locator('p.lab-ok')).toHaveCount(3);
    const security = row('Software security and assurance');
    await expect(security).toContainText('Required · Direct evidence');
    await expect(security).toContainText('software security reviews');
    await expect(security.locator('.citation')).toHaveAttribute('href', '/experience.html#assurance');
    await expect(row('CompTIA Security+')).toContainText('Preferred · Direct evidence');
    await page.locator('#again').click();
    await sample('AI Platform Engineer');
    await expect(row('Kubernetes')).toContainText('Required · Direct evidence');
    await expect(row('AWS')).toContainText('Preferred · Adjacent experience');
    await expect(row('Infrastructure as code')).toContainText('Preferred · Adjacent experience');
    await page.locator('#again').click();
    await sample('Flight Software Engineer');
    await expect(row('Flight and embedded systems')).toContainText('Required · Adjacent experience');
    await expect(row('Minimum years of experience')).toContainText('Required · Evidence gap');
    await expect(row('Clearance or work eligibility')).toContainText('Required · Evidence gap');
    await expect(row('Graduate degree')).toContainText('Preferred · Evidence gap');
});

test('source requests stay local, preserve the right history label and lead to working instructions', async ({ page }) => {
    const { readFileSync } = require('node:fs');
    const source = file => readFileSync(require('node:path').join(process.env.SITE_ROOT, file), 'utf8');
    const headers = { 'X-Portfolio-Fixture': '1' };
    const answers = [];
    // Synthetic discovery is available. The browser must not submit text to
    // it to resolve a link, even when the visitor uses the provider button.
    await page.route('/js/assistant-client.js', route => route.fulfill({
        contentType: 'text/javascript',
        body: source('js/assistant-client.js').replace('const enabled = false;', 'const enabled = location.hostname === "127.0.0.1";')
    }));
    await page.route('/api/health', route => route.fulfill({ headers, json: { ready: true, v: 1,
        provider: 'ollama', model: 'local-fixture', corpus: JSON.parse(source('data/evidence.json')).version } }));
    await page.route('/api/assist', route => {
        answers.push(route.request().method());
        return route.fulfill({ headers, json: {} });
    });
    await page.setViewportSize({ width: 320, height: 660 });
    await page.goto('/ask.html');
    const body = page.locator('#answer-body');
    await page.locator('#message').fill('Where can I find your GitHub?');
    await page.locator('#live').click();
    await expect(page.locator('#answer-source')).toContainText('Nothing sent');
    await expect(page.locator('#notice')).toContainText('available locally');
    await expect(body.getByRole('link', { name: 'Roman’s GitHub profile' })).toHaveAttribute('href', 'https://github.com/romandidomizio');
    await page.locator('#again').click();
    await submit(page, 'Can I see your P-10 notebook?');
    await expect(body.locator('a[href="/engineering.html#code"]')).toBeVisible();
    await expect(body.locator('a.citation')).toHaveAttribute('href', '/curiosity.html');
    await page.locator('#again').click();
    await submit(page, 'Is A Love Letter to Love Letter on GitHub?');
    await expect(body.locator('a')).toHaveCount(1);
    await expect(body.locator('a')).toHaveAttribute('href', '/projects.html#love-letter');
    await expect(body).toContainText('can’t verify a public repository');
    await page.locator('#recent summary').click();
    await page.locator('#recent-list button').filter({ hasText: 'Roman on GitHub' }).click();
    await expect(page.locator('#answer-title')).toHaveText('Roman on GitHub');
    await page.locator('#again').click();
    await submit(page, 'How do I run the public test suite?');
    await expect(body).toContainText('python3 _tools/evaluate.py');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await body.getByRole('link', { name: 'Read the test instructions' }).click();
    await expect(page.locator('#evaluation')).toContainText('python3 _tools/evaluate.py');
    await expect(page.locator('#code')).toContainText('Curiosity coursework');
    expect(answers).toEqual([]);
});

test('role comparison keeps product priorities and limits an equivalent degree to adjacent evidence', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await page.goto('/ask.html?mode=job');
    const rows = page.locator('#job-detail .job-row');
    const row = title => rows.filter({ has: page.getByRole('heading', { name: title, exact: true }) });
    await submit(page, 'Required: Azure, Terraform, GitLab CI/CD pipeline development, Bachelor’s degree in physics or equivalent\n' +
        'Preferred: GCP, Ansible and GitHub Actions');
    await expect(rows).toHaveCount(7);
    for (const title of ['Microsoft Azure', 'Terraform', 'GitLab CI', 'Bachelor’s degree']) {
        await expect(row(title)).toContainText('Required · Adjacent experience');
    }
    for (const title of ['Google Cloud', 'Ansible']) {
        await expect(row(title)).toContainText('Preferred · Adjacent experience');
    }
    await expect(row('Bachelor’s degree').locator('a').first()).toHaveAttribute('href', '/education.html');
    await expect(row('GitLab CI')).toContainText('GitHub Actions');
    await expect(row('CI/CD and workflow automation')).toContainText('Preferred · Direct evidence');
    await page.locator('[data-view="ramp"]').click();
    await expect(rows).toHaveCount(6);
    await expect(row('Bachelor’s degree')).toContainText('computer science');
    await page.locator('[data-view="strong"]').click();
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText('GitHub Actions');
    await page.locator('#again').click();
    await submit(page, 'Required: Azure\nPreferred: AKS and Google Cloud');
    await expect(row('Microsoft Azure')).toContainText('Clarify');
    await expect(row('Google Cloud')).toContainText('Preferred · Adjacent experience');
    await page.locator('#again').click();
    await submit(page, 'Required: GitLab platform administration\nPreferred: GitHub Actions');
    await expect(rows).toHaveCount(2);
    await expect(row('GitLab')).toContainText('Required · Adjacent experience');
    await expect(row('CI/CD and workflow automation')).toContainText('Preferred · Direct evidence');
    await page.locator('[data-view="ramp"]').click();
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText('Administration of the named platform needs separate confirmation.');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test('workflow experience stays separate from runner administration and Bitbucket CI', async ({ page }) => {
    await page.setViewportSize({ width: 350, height: 780 });
    await page.goto('/ask.html?mode=job');
    const rows = page.locator('#job-detail .job-row');
    for (const [requirement, title] of [
        ['GitHub Actions runner administration', 'GitHub Actions administration'],
        ['Manage organization-wide GitHub Actions settings', 'GitHub Actions administration'],
        ['Bitbucket CI/CD', 'Bitbucket Pipelines'],
        ['GitHub Actions, including self-hosted runners', 'GitHub Actions administration'],
        ['GitHub Actions, including platform administration', 'GitHub Actions administration'],
        ['GitHub Actions, including self-hosted runners and cloud runners', 'GitHub Actions administration'],
        ['GitHub Actions, including cloud runners and self-hosted runners', 'GitHub Actions administration'],
        ['Continuous integration and delivery with Bitbucket', 'Bitbucket Pipelines']
    ]) {
        await submit(page, 'Required: ' + requirement + '\nPreferred: GitHub Actions workflows');
        await expect(rows).toHaveCount(2);
        await expect(rows.filter({ hasText: title })).toContainText('Required · Adjacent experience');
        await page.locator('[data-view="ramp"]').click();
        await expect(rows).toHaveCount(1);
        await expect(rows).toContainText(title);
        await expect(rows.locator('a').first()).toHaveAttribute('href', '/experience.html#weownnet');
        await page.locator('[data-view="strong"]').click();
        await expect(rows).toHaveCount(1);
        await expect(rows).toContainText('Preferred · Direct evidence');
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(350);
        await page.locator('#again').click();
    }
    await submit(page, 'Required: GitHub Actions & Bitbucket CI/CD');
    await expect(rows).toHaveCount(2);
    await expect(rows.filter({ hasText: 'Direct evidence' })).toContainText('GitHub Actions');
    await expect(rows.filter({ hasText: 'Adjacent experience' })).toContainText('Bitbucket Pipelines');
});

test('a CI list keeps all three skills and distinguishes integration from delivery', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 768 });
    await page.goto('/ask.html?mode=job');
    const rows = page.locator('#job-detail .job-row');
    await submit(page, 'Required: GitHub Actions runner administration + Bitbucket CI/CD + Python');
    await expect(rows).toHaveCount(3);
    await expect(rows.filter({ hasText: 'Python' })).toContainText('Required · Direct evidence');
    await page.locator('[data-view="ramp"]').click();
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText('GitHub Actions administration');
    await expect(rows.nth(1)).toContainText('Bitbucket Pipelines');
    await page.locator('#again').click();
    await submit(page, 'Required: GitHub Actions workflows, Jira permissions preferred');
    await expect(rows).toHaveCount(2);
    await expect(rows.filter({ hasText: 'GitHub Actions workflows' })).toContainText('Required · Direct evidence');
    await expect(rows.filter({ hasText: 'Jira permissions' })).toContainText('Preferred · Adjacent experience');
    await page.locator('#again').click();
    for (const phrase of ['GitHub Actions for CI and CD', 'GitHub Actions + CI/CD', 'CI/CD & GitHub Actions']) {
        await submit(page, 'Required: ' + phrase);
        await expect(rows).toHaveCount(1);
        await expect(rows).toContainText('Continuous delivery');
        await page.locator('#again').click();
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
