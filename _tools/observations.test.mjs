import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { landing, linkAction, observe } from '../js/observations.js';
import { startTask } from '../js/lab-ui.js';

const origin = 'https://romandidomizio.com';

test('collection and deletion stay off in every static document', () => {
    const root = new URL('../', import.meta.url);
    for (const file of readdirSync(root).filter(name => name.endsWith('.html'))) {
        const document = readFileSync(new URL(file, root), 'utf8');
        assert.doesNotMatch(document, /\/api\/events|\/js\/(?:analytics|choices|consent|observations|vitals)\.js/);
    }
    const controller = readFileSync(new URL('js/analytics.js', root), 'utf8');
    assert.match(controller, /^const enabled = false;\nconst deletionEnabled = false;\n/);
});

test('only broad referral groups and initial approved campaign codes can leave a page', () => {
    const values = [
        ['https://www.google.com/search?q=test', 'google'],
        ['https://lnkd.in/example', 'linkedin'],
        ['https://www.bing.com/', 'bing'],
        ['https://github.com/unknown', 'github'],
        [origin + '/ask.html?example=1', 'internal'],
        ['https://github.com.example.org', 'other'],
        ['http://www.google.com/', 'unknown'],
        ['https://www.google.com:8443/', 'unknown'],
        ['data:text/plain,sample', 'unknown'],
        ['', 'unknown'],
        ['example', 'unknown']
    ];
    for (const [url, source] of values) {
        for (const campaign of ['application', 'profile', 'github', 'linkedin']) {
            assert.deepEqual(landing(url, '?private=text&utm_campaign=' + campaign + '&another=sample', origin),
                { source, campaign });
        }
        for (const search of ['', '?utm_campaign=demo', '?utm_campaign=application&utm_campaign=application',
            '?utm_campaign=linkedin+notes', '?utm_campaign=linkedin%00', '?utm_campaign=PROFILE']) {
            assert.deepEqual(landing(url, search, origin), { source, campaign: 'none' });
        }
    }
});

test('link counts describe activation, without sending a destination or assuming success', () => {
    const resume = '/Roman-Di-Domizio-Resume.pdf';
    const packet = '/downloads/Roman-Di-Domizio-Portfolio.pdf';
    for (const [url, result] of [
        [resume, 'resume_click'], [origin + packet, 'portfolio_export'],
        ['https://github.com/romandidomizio', 'source_click'], ['https://arxiv.org/abs/1802.04431', 'source_click'],
        ['mailto:didomizio214@gmail.com', 'contact_click'],
        ['mailto:didomizio214@gmail.com?subject=Rangebook%20repository%20request', 'contact_click'],
        ['mailto:person@example.org?body=didomizio214@gmail.com'],
        ['mailto:didomizio214@gmail.com.example.org?subject=Example'],
        ['mailto:didomizio214@gmail.com,person@example.org'],
        ['https://www.linkedin.com/in/roman-di-domizio', 'contact_click'],
        ['https://example.org' + packet], ['mailto:person@example.org'],
        ['https://github.com.example.org'], ['blob:https://example.org/file'], ['#work'], ['/ask.html']
    ]) assert.equal(linkAction(url, origin), result);
});

function setup(t, pathname) {
    const win = new EventTarget();
    const data = {
        window: win, document: { visibilityState: 'visible', dispatchEvent: event => win.dispatchEvent(event) },
        innerWidth: 390, location: { pathname, origin }
    };
    for (const [key, value] of Object.entries(data)) {
        Object.defineProperty(globalThis, key, { value, configurable: true });
        t.after(() => { delete globalThis[key]; });
    }
    const log = [];
    const consent = { submit: x => log.push(x), getState: () => ({ landed: true }) };
    return { data, log, consent, win };
}

test('one decision and result per open, no clicks or errors replayed after stop', t => {
    const { data, log, consent, win } = setup(t, '/report.html');
    const emit = name => win.dispatchEvent(new CustomEvent(name, { detail: 'omitted' }));
    emit('lab:decision');
    const stop = observe(consent);
    assert.equal(log.length, 2);
    data.document.visibilityState = 'hidden';
    emit('portfolio:data-error');
    emit('lab:decision');
    assert.equal(log.length, 2);
    data.document.visibilityState = 'visible';
    for (let i = 0; i < 2; i++) {
        emit('lab:decision');
        emit('lab:result');
        emit('portfolio:data-error');
    }
    stop();
    emit('lab:fallback');
    assert.deepEqual(log.map(x => x.event), ['page_view', 'lab_open', 'lab_action', 'lab_complete', 'data_error']);
    assert.ok(log.every(x => x.device === 'small' && x.page === '/report.html'));
    assert.ok(!JSON.stringify(log).includes('omitted'));
});

for (const [type, page, action, result] of [
    ['lab', '/operations.html', 'lab_action', 'lab_complete'],
    ['assistant', '/ask.html', 'assistant_start', 'assistant_fallback']
]) {
    test('count an asynchronous ' + type + ' outcome only during the grant it began under', t => {
        const { data, log, consent } = setup(t, page);
        const stage = type === 'lab' ? 'result' : 'fallback';
        const before = startTask(type);
        const stop = observe(consent);
        before(stage);
        data.document.visibilityState = 'hidden';
        const hidden = startTask(type);
        data.document.visibilityState = 'visible';
        hidden(stage);
        assert.ok(!log.some(x => x.event === result || x.event === action));
        const during = startTask(type);
        assert.equal(log.filter(x => x.event === action).length, 1);
        stop();
        const again = observe(consent);
        during(stage);
        assert.ok(!log.some(x => x.event === result));
        const next = startTask(type);
        next(stage);
        next(stage);
        again();
        assert.equal(log.filter(x => x.event === action).length, 2);
        assert.equal(log.filter(x => x.event === result).length, 1);
        assert.ok(log.every(x => !Object.hasOwn(x, 'detail')));
    });
}
