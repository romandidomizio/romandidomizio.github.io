import { byId as get, el, fmt, startTask, dataUnavailable } from './lab-ui.js';
import { withDeadline } from './deadline.js';
import { disclosure, hasService, liveClient } from './assistant-client.js';
import { loadEvidence, question, search, selectAnswer } from './evidence.js';
import { present, referenceTitle } from './ask-view.js';

const client = liveClient();
const discovery = liveClient();
const tasks = {
    ask: {
        heading: 'What would you like to know?', label: 'Your question', action: 'Find evidence',
        placeholder: 'What did Roman personally build?', caption: 'Question',
        share: 'Your question and the relevant public facts will be sent for selection. Only reviewed source wording can appear here.',
        starters: [
            'Give me Roman’s strongest example of engineering ownership.',
            'What did Roman personally build, and what did his team deliver?',
            'Show me a time two models agreed and still got it wrong.',
            'Which parts of the inference savings were measured?'
        ]
    },
    job: {
        heading: 'Compare a job description', label: 'Public role title or requirements', action: 'Compare locally',
        placeholder: 'Required · Python, Kubernetes, RAG\nPreferred · AWS, Terraform', caption: 'Role comparison',
        share: 'Your full text, the listed requirements and supporting public facts will be sent. Do not include applicant details, internal hiring notes or contact information.',
        starters: [
            'AI Platform Engineer\nRequired: Python, Kubernetes, Docker and RAG\nPreferred: AWS, Terraform',
            'Software Security Engineer\nRequired: STIGs, static analysis, Python and software security reviews\nPreferred: Security+',
            'Flight Software Engineer\nRequired: C++, embedded systems, five years of flight experience and an active clearance\nPreferred: a graduate degree'
        ]
    },
    scenario: {
        heading: 'Describe one decision', label: 'Your scenario request', action: 'Preview locally',
        placeholder: 'What happens if the team has only two workers?', caption: 'Scenario preview',
        share: 'Your request will be sent to propose settings for a registered lab. A response cannot start a run.',
        starters: [
            'Build a lab scenario where one missing record changes the outcome.',
            'Try the rover alert at sample 4,635 with a cutoff of 117 votes.',
            'Compare private memory with two workers in a capacity test.'
        ]
    }
};
const message = get('message');
const submit = get('submit');
const live = get('live');
const status = get('notice');
// Only load the selected path. A question needs neither job rules nor mission code.
const params = new URLSearchParams(location.search).getAll('mode');
const task = params.length === 1 && Object.hasOwn(tasks, params[0]) ? params[0] : 'ask';
let provider, index, extension, current, request = 0, busy = false, loader;
const recent = [];
const localLabel = { ask: 'Local evidence search', job: 'Local requirement matching', scenario: 'Local scenario builder' };

function notify(text = '', problem = false) {
    status.textContent = text;
    status.toggleAttribute('data-problem', problem);
}
function count() {
    const n = message.value.length;
    get('counter').textContent = fmt(n) + ' / ' + fmt(message.maxLength);
}
function active(isBusy, retry = false) {
    busy = isBusy;
    live.disabled = busy;
    get('cancel').hidden = !busy;
    submit.textContent = busy ? 'Use local result' : tasks[task].action;
    const destination = provider?.fixture ? 'test fixture' : provider?.provider === 'openai' ? 'OpenAI' : 'Ollama';
    live.textContent = (retry ? 'Retry with ' : 'Send to ') + destination;
}
function stop(clear = false) {
    request++;
    client.cancel(clear);
    if (task) active(false);
}
function wipe() {
    stop(true);
    recent.length = 0;
    current = null;
    message.value = '';
    message.removeAttribute('aria-invalid');
    get('answer-body').replaceChildren();
    get('answer').hidden = get('recent').hidden = true;
    get('recent-list').replaceChildren();
    get('recent').open = false;
    notify();
    count();
}
function choose() {
    const t = tasks[task];
    const job = task === 'job';
    for (const tab of document.querySelectorAll('[data-task]')) {
        if (tab.dataset.task === task) tab.setAttribute('aria-current', 'page');
        else tab.removeAttribute('aria-current');
    }
    get('task-heading').textContent = t.heading;
    get('again').textContent = job ? 'Compare another role' : task === 'scenario' ? 'Try another scenario' : 'Ask another';
    get('ask-label').textContent = t.label;
    message.rows = job ? 7 : 4;
    message.maxLength = job ? 6000 : 1200;
    message.placeholder = t.placeholder;
    get('job-notes').hidden = !job;
    get('scenario-notes').hidden = task !== 'scenario';
    get('privacy-hint').textContent = (job ? 'Use only public job information. ' : '') +
        'Local searches stay on this device. Omit private information and credentials.';
    get('privacy-hint').append(' ', el('a', { href: '/privacy.html#ai' }, 'How I handle requests'));
    get('shared-data').textContent = t.share + ' Previously submitted text cannot be recalled by clearing this page.';
    get('starters-title').textContent = job ? 'Try a sample role' : task === 'scenario' ? 'Try a request' : 'Try a question';
    get('starters').replaceChildren(...t.starters.map(text => {
        const button = el('button', { type: 'button' }, text.split('\n')[0]);
        button.addEventListener('click', () => {
            message.value = text;
            count();
            run(false);
        });
        return button;
    }));
    active(false);
    count();
}

function archive(entry) {
    if (current && current !== entry) recent.unshift(current);
    recent.splice(4);
    current = entry;
    get('recent').hidden = !recent.length;
    get('recent-list').replaceChildren(...recent.map((item, position) => {
        const button = el('button', { type: 'button' }, (position + 1) + ' · ' + item.caption);
        button.addEventListener('click', () => {
            stop();
            notify();
            message.removeAttribute('aria-invalid');
            recent.splice(position, 1);
            message.value = '';
            count();
            archive(item);
        });
        return button;
    }));
    present(entry, index, extension?.render);
}

// Keep past answers in the local history, but retire a runnable proposal
// as soon as a new request is being composed.
function retirePreview() {
    if (task !== 'scenario') return;
    get('answer').hidden = true;
    get('answer-body').replaceChildren();
}

function localResult(text) {
    if (extension) return extension.match(text, index);
    const result = search(text, index);
    return { result, input: result.available ? { text } : null, validate: raw => selectAnswer(raw, result, index) };
}

async function run(remote) {
    if (!index || (remote && (!provider || busy))) return;
    stop();
    const token = request;
    notify();
    message.removeAttribute('aria-invalid');
    retirePreview();
    let result, input, validate;
    try {
        const text = question(message.value, task);
        ({ result, input, validate } = localResult(text));
    } catch (error) {
        notify(error.message, true);
        message.setAttribute('aria-invalid', 'true');
        message.focus();
        return;
    }
    const finish = startTask('assistant');
    let mode = localLabel[task];
    if (remote) {
        if (!input) {
            if (result.navigation) notify('These links are available locally. No request was sent.');
            else notify('No request sent. The evidence or description is outside the provider limits. Showing a local result.', true);
            mode += ' · Nothing sent';
        } else {
            active(true);
            notify(provider.fixture ? 'Checking the test fixture…' : 'Checking the selected provider and evidence…');
            try {
                const response = await client.submit(provider, task, input, validate);
                if (request !== token) return;
                result = response;
                mode = provider.fixture ? 'Synthetic provider fixture · Test only' :
                    (provider.provider === 'openai' ? 'OpenAI' : 'Ollama') + ' · ' + provider.model + ' · Verified selections';
                notify();
            } catch {
                if (request !== token) return;
                finish('fallback');
                notify('No verified reply arrived. Showing the local result. Check the notice before resubmitting.', true);
                mode += ' · Provider unavailable or unverified';
            } finally {
                if (request === token) active(false, mode.startsWith('Local'));
            }
        }
    }
    if (request !== token) return;
    const caption = referenceTitle(result.navigation) ??
        (task === 'ask' && result.ids.length ? index.get(result.ids[0]).scope : tasks[task].caption);
    archive({ task, mode, caption, result, view: 'all' });
}

function bind() {
    // WebKit can restore an old field after Back even with autocomplete off.
    // Discard any restored text before enabling the controls.
    message.value = '';
    choose();
    submit.addEventListener('click', () => run(false));
    live.addEventListener('click', () => run(true));
    get('cancel').addEventListener('click', () => {
        stop();
        notify('Canceled. A submitted request may already have reached the provider.');
        live.focus();
    });
    get('clear').addEventListener('click', () => {
        wipe();
        message.focus();
        notify('Cleared the input and history on this page.');
    });
    get('again').addEventListener('click', () => {
        retirePreview();
        const canceled = busy;
        stop();
        message.value = '';
        message.removeAttribute('aria-invalid');
        notify(canceled ? 'Canceled the earlier request. It may already have reached the provider.' : '');
        count();
        message.focus();
    });
    message.addEventListener('input', () => {
        retirePreview();
        const canceled = busy;
        if (busy) stop();
        else active(false);
        message.removeAttribute('aria-invalid');
        count();
        notify(canceled ? 'Canceled the earlier request. It may already have reached the provider.' : '');
    });
    window.addEventListener('pagehide', () => {
        wipe();
        loader?.abort();
        discovery.cancel();
    });
    window.addEventListener('pageshow', event => {
        if (event.persisted) wipe();
    });
}

async function loadMode() {
    if (task === 'job') return import('./ask-job.js');
    if (task === 'scenario') return import('./ask-scenario.js');
    return null;
}

let refresh = false;
async function load() {
    // A browser may remember a failed module import for this document.
    if (refresh) return location.reload();
    const note = get('search-note');
    note.setAttribute('aria-busy', 'true');
    get('retry-load').hidden = true;
    get('load-status').textContent = 'Opening the public evidence…';
    loader?.abort();
    const attempt = loader = new AbortController();
    try {
        const loaded = await withDeadline(signal => Promise.all([
            loadEvidence(signal),
            loadMode().catch(error => {
                if (loader === attempt) refresh = true;
                throw error;
            })
        ]), attempt.signal, 8000);
        if (attempt !== loader) return;
        [index, extension] = loaded;
        get('load-status').textContent = '';
        bind();
        get('assistant').hidden = false;
        note.hidden = true;
    } catch {
        if (attempt !== loader) return;
        dataUnavailable();
        if (refresh) {
            get('load-status').textContent = 'This tool did not load. Reload the page or use the direct links below.';
            get('retry-load').textContent = 'Reload this page';
        } else {
            get('load-status').textContent = 'The evidence index is unavailable or out of date. Use the direct links below or try again.';
        }
        get('retry-load').hidden = false;
        return;
    } finally {
        if (attempt === loader) {
            note.removeAttribute('aria-busy');
            note.removeAttribute('data-reserve');
        }
    }
    if (!hasService) return;
    provider = await discovery.prepare(index.version);
    if (!provider) return;
    get('provider-heading').textContent = provider.fixture ? 'Optional synthetic test' : 'Optional provider';
    get('provider').textContent = disclosure(provider);
    active(false);
    get('service').hidden = false;
}
get('retry-load').addEventListener('click', load);
load();
