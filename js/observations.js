// Only the consented runtime imports this module. No selectors depend on
// visitor-provided content and no URL or error text enters an event.
const labs = new Set(['telemetry', 'operations', 'verification', 'report', 'inference',
    'memory', 'simulation', 'playground', 'capacity', 'pruning']);
const campaigns = new Set(['application', 'profile', 'github', 'linkedin']);
const referrals = new Map([
    ['www.google.com', 'google'], ['google.com', 'google'],
    ['www.bing.com', 'bing'], ['bing.com', 'bing'],
    ['github.com', 'github'], ['www.linkedin.com', 'linkedin'],
    ['linkedin.com', 'linkedin'], ['lnkd.in', 'linkedin']
]);

export function landing(referrer, search, origin) {
    let source = 'unknown', campaign = 'none';
    if (referrer) {
        try {
            const from = new URL(referrer);
            if (from.origin === origin) source = 'internal';
            else if (from.protocol === 'https:' && !from.port && !from.username && !from.password) {
                source = referrals.get(from.hostname) || 'other';
            }
        } catch { /* A missing referral might be a privacy preference. */ }
    }
    const tags = new URLSearchParams(search).getAll('utm_campaign');
    if (tags.length === 1 && campaigns.has(tags[0])) campaign = tags[0];
    return { source, campaign };
}

export function linkAction(href, origin) {
    let url;
    try { url = new URL(href, origin); } catch { return; }
    if (url.origin === origin) {
        if (url.pathname === '/Roman-Di-Domizio-Resume.pdf') return 'resume_click';
        if (url.pathname === '/downloads/Roman-Di-Domizio-Portfolio.pdf') return 'portfolio_export';
    }
    // Project requests include a suggested subject. Only the recipient
    // determines the event. Never collect a subject, body or address.
    if ((url.protocol === 'mailto:' && url.pathname === 'didomizio214@gmail.com') ||
        url.href === 'https://www.linkedin.com/in/roman-di-domizio') return 'contact_click';
    if (url.origin === 'https://github.com' || url.origin === 'https://arxiv.org') return 'source_click';
}

export function observe(consent, continuouslyVisible) {
    const page = location.pathname === '/index.html' ? '/' : location.pathname;
    const slug = page === '/' ? 'index' : page.slice(1, -5);
    const lab = labs.has(slug);
    const media = new WeakSet();
    const listeners = new AbortController();
    const { signal } = listeners;
    const on = (name, handle) => window.addEventListener(name, handle, { capture: true, signal });
    const send = (event, fields = {}) => {
        if (signal.aborted || (document.visibilityState !== 'visible' && event !== 'web_vital')) return false;
        const device = innerWidth < 620 ? 'small' : innerWidth < 1024 ? 'medium' : 'large';
        void consent.submit({ event, page, device, ...fields });
        return true;
    };
    const emit = event => send(event, { target: slug });
    send('page_view');
    if (!consent.getState().landed) send('landing', landing(document.referrer, location.search, location.origin));
    if (['curiosity', 'sugar'].includes(slug)) emit('case_view');
    if (lab) {
        // Count the first meaningful action and first result per visible lab
        // visit. Repeated clicks, resets and reruns do not inflate the funnel.
        let action = false, complete = false;
        function first() {
            if (!action) action = emit('lab_action');
        }
        emit('lab_open');
        on('lab:decision', first);
        function result() {
            first();
            if (!complete) complete = emit('lab_complete');
        }
        const fallback = () => emit('lab_fallback');
        on('lab:result', result);
        on('lab:fallback', fallback);
        on('lab:task', ({ detail }) => {
            if (!(detail instanceof EventTarget) || document.visibilityState !== 'visible') return;
            first();
            detail.addEventListener('result', result, { once: true, signal });
            detail.addEventListener('fallback', fallback, { once: true, signal });
        });
    }
    if (slug === 'ask') {
        on('assistant:task', ({ detail }) => {
            if (!(detail instanceof EventTarget) || !emit('assistant_start')) return;
            detail.addEventListener('fallback', () => emit('assistant_fallback'), { once: true, signal });
        });
    }
    on('click', event => {
        if (!event.isTrusted || !(event.target instanceof Element)) return;
        const target = event.target.closest('a[href], button');
        if (!target || target.disabled) return;
        if (target.id === 'copy-email') return send('contact_click');
        if (slug === 'portfolio' && ['html-cases', 'print-cases'].includes(target.id)) return send('portfolio_export');
        if (target.matches('a')) {
            const action = linkAction(target.href, location.origin);
            if (action) send(action);
        }
    });
    on('playing', event => {
        if (!event.isTrusted || !(event.target instanceof HTMLVideoElement) || media.has(event.target)) return;
        if (emit('video_play')) media.add(event.target);
    });
    on('ended', event => {
        if (event.isTrusted && media.delete(event.target)) emit('video_complete');
    });

    const errors = new Set();
    function once(event) {
        if (errors.has(event)) return;
        if (send(event)) errors.add(event);
    }
    on('error', e => {
        if (e.isTrusted) once(e.target === window ? 'client_error' : 'data_error');
    });
    on('unhandledrejection', e => { if (e.isTrusted) once('client_error'); });
    on('portfolio:data-error', () => once('data_error'));

    // Never replay events from before the choice. Only a page visited with
    // an existing grant can contribute a whole-navigation measurement.
    let finish;
    if (continuouslyVisible?.()) {
        import('./vitals.js').then(({ observeVitals }) => {
            if (!signal.aborted && continuouslyVisible() && consent.getState().granted) {
                finish = observeVitals((target, value) => send('web_vital', { target, value }));
            }
        }).catch(() => {});
    }
    return flush => {
        try { finish?.(Boolean(flush)); }
        finally { listeners.abort(); }
    };
}
