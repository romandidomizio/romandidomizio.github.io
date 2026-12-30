import { createConsent } from './consent.js';

function node(tag, text, id) {
    const item = document.createElement(tag);
    if (text) item.textContent = text;
    if (id) item.id = id;
    return item;
}

function notice(s) {
    if (s.deleting) return 'Off. Requesting deletion for this tab…';
    if (s.deletion === 'pending') {
        return 'Off. This tab has saved receipts. Deletion is unconfirmed. Keep this tab open to request it or try again.';
    }
    if (s.deletion === 'confirmed') return 'Off. The server confirmed deletion for the receipts available in this tab.';
    if (s.deletion === 'empty') return 'Off. No receipts were available here to submit.';
    if (s.blocked) return 'Off. Your browser’s privacy signal prevents collection.';
    if (!s.storage) return 'Off. This tab can’t store a choice. It may not have access to earlier receipts.';
    if (!s.enabled) return 'Off. This site isn’t accepting new events.';
    if (s.granted && s.pending >= 300) return 'Paused at this tab’s limit of 300 receipts. You can still stop and delete.';
    if (s.granted) return 'On in this tab. Use Stop and delete here or on the privacy page to withdraw.';
    if (s.declined) return 'Off. I’ll keep analytics off in this tab unless you choose to allow it.';
    return 'Off by default. The site works either way.';
}

function panel(container) {
    const prompt = node('p', 'May I count visits, lab actions, video plays, clicks and errors, and measure page speed to improve this site?');
    const scope = node('p', 'Events can include the page, screen size range, referral group and campaign. I leave out your text and files.');
    const stop = node('p', 'To withdraw, use Stop and delete before closing this tab. Clearing its data removes the receipts I need to find your events.');
    const controls = node('div');
    controls.className = 'privacy-actions';
    const status = node('p', '', 'analytics-state');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-atomic', 'true');
    status.tabIndex = -1;
    const details = node('details');
    const more = node('a', 'Privacy, hosting and contact');
    more.href = '/privacy.html#hosting';
    details.append(node('summary', 'What happens to my events?'),
        node('p', 'My report covers 30 calendar days including today, in UTC. The server removes expired records during cleanup. After deletion it keeps a protected receipt code and date for another 30-day window to block late submissions. Totals for duplicate events can remain.'),
        node('p', 'Global Privacy Control and Do Not Track keep collection off. Your browser can still send saved receipts for deletion. Counting stops if the tab loses storage or reaches 300 receipts. Browser restoration can affect access to receipts.'), more);
    container.append(prompt, scope, controls, status, stop, details);

    function button(id, label) {
        const item = node('button', label, 'analytics-' + id);
        item.type = 'button';
        item.hidden = true;
        controls.append(item);
        return item;
    }
    const decline = button('decline', 'Keep off');
    const allow = button('allow', 'Allow in this tab');
    const withdraw = button('stop', 'Stop and delete this tab’s events');
    const retry = button('retry', 'Delete saved events');
    function bind(consent) {
        for (const [item, choose] of [[allow, consent.grant], [decline, consent.decline],
            [withdraw, consent.withdraw], [retry, consent.retry]]) {
            item.addEventListener('click', event => {
                if (!event.isTrusted || item.hidden || document.visibilityState !== 'visible') return;
                choose();
                status.focus();
            });
        }
    }
    function update(s) {
        const canChoose = s.enabled && s.storage && !s.blocked && !s.granted && !s.deleting && !s.pending;
        prompt.hidden = !s.enabled || s.granted || s.blocked || s.deleting || s.deletion === 'pending';
        allow.hidden = decline.hidden = !canChoose;
        withdraw.hidden = !s.granted;
        retry.hidden = !s.deletionEnabled || s.deletion !== 'pending' || s.deleting;
        controls.hidden = allow.hidden && withdraw.hidden && retry.hidden;
        const text = notice(s);
        if (status.textContent !== text) status.textContent = text;
    }
    return { bind, update };
}

// On the privacy page the choices stay in the reading order. Elsewhere a
// voluntary footer control opens them without interrupting the current task.
function interfaceForPage() {
    const inline = document.getElementById('analytics-options');
    if (inline) {
        const form = panel(inline);
        inline.hidden = false;
        document.getElementById('privacy-default').hidden = true;
        return form;
    }
    const dialog = node('dialog', '', 'analytics-dialog');
    const links = document.querySelector('.site-footer-links, .hm-explore-actions');
    if (!links || !dialog.showModal) return;
    const style = node('link');
    style.rel = 'stylesheet';
    style.href = '/css/privacy.css';
    document.head.append(style);
    const open = node('button', 'Analytics choices', 'analytics-open');
    open.type = 'button';
    open.setAttribute('aria-haspopup', 'dialog');
    links.append(open);
    const title = node('h2', 'Analytics choices', 'analytics-title');
    title.tabIndex = -1;
    title.autofocus = true;
    const done = node('button', 'Close', 'analytics-close');
    done.type = 'button';
    dialog.setAttribute('aria-labelledby', title.id);
    const header = node('div');
    header.className = 'privacy-title';
    header.append(title, done);
    dialog.append(header);
    document.body.append(dialog);
    const form = panel(dialog);
    open.addEventListener('click', () => {
        if (document.querySelector('dialog[open]')) return;
        dialog.showModal();
        dialog.scrollTop = 0;
    });
    done.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => open.focus());
    return {
        bind: form.bind,
        update(state) {
            form.update(state);
            const text = state.granted ? 'Manage analytics' : state.pending ? 'Event deletion' : 'Analytics choices';
            if (open.textContent !== text) open.textContent = text;
        }
    };
}

export function start(options) {
    let form, active, consent;
    let completeVisit = true, departing = false;
    function end(flush = false) {
        completeVisit = false;
        const session = active;
        active = undefined;
        session?.stop?.(flush);
    }
    // Finalize measurements before the controller releases the tab record.
    window.addEventListener('pagehide', event => {
        if (!event.isTrusted) return;
        departing = true;
        end(true);
    });

    function change(state) {
        form?.update(state);
        if (!state.granted) return end();
        if (departing || active || document.visibilityState !== 'visible') return;
        const visit = active = {};
        // No events before opt-in. No collection dependency can block deletion.
        import('./observations.js').then(({ observe }) => {
            if (active !== visit || document.visibilityState !== 'visible') {
                if (active === visit) end();
                return;
            }
            visit.stop = observe(consent, completeVisit && state.landed ? options.continuouslyVisible : null);
            if (active !== visit) visit.stop();
        }).catch(() => { /* The controls and all local features still work. */ });
    }
    consent = createConsent({ ...options, onChange: change });
    const initial = consent.getState();
    if (!initial.deletionEnabled) return;
    form = interfaceForPage();
    form?.bind(consent);
    change(initial);
    // A BFCache return can have the same grant as when the page departed.
    const refresh = () => change(consent.getState());
    window.addEventListener('pageshow', event => {
        if (!event.isTrusted) return;
        departing = false;
        refresh();
    });
    document.addEventListener('visibilitychange', refresh);
}
