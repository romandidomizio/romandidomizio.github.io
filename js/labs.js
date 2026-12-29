import { byId, el } from './lab-ui.js';

const lists = [...document.querySelectorAll('[data-topics]')];
const tags = [...new Set(lists.flatMap(r => r.dataset.topics.split(' ')))];
const controls = byId('lab-filters');
function filter(topic, push = false) {
    if (!tags.includes(topic)) topic = 'all';
    for (const item of lists) item.hidden = topic !== 'all' && !item.dataset.topics.split(' ').includes(topic);
    const shown = lists.filter(x => !x.hidden).length;
    byId('lab-count').textContent = `Showing ${shown} of ${lists.length} interactive ${lists.length === 1 ? 'example' : 'examples'}.`;
    byId('experiments').hidden = !byId('experiments').querySelector('[data-topics]:not([hidden])');
    for (const button of controls.children) button.setAttribute('aria-pressed', String(button.dataset.topic === topic));
    if (push) {
        const url = new URL('/labs.html', location.href);
        if (topic !== 'all') url.searchParams.set('topic', topic);
        if (location.href !== url.href) history.pushState(null,'',url);
    }
}
function sync() {
    const target = location.hash.length > 1 ? document.getElementById(location.hash.slice(1)) : null;
    const topic = new URLSearchParams(location.search).get('topic');
    filter(target?.dataset.topics && !target.dataset.topics.split(' ').includes(topic) ? 'all' : topic);
    if (target) target.scrollIntoView({ block: 'start', behavior: 'instant' });
}
for (const topic of ['all', ...tags]) {
    const label = topic === 'ai' ? 'AI' : topic[0].toUpperCase() + topic.slice(1);
    const button = el('button', { type: 'button', 'data-topic': topic }, label);
    button.addEventListener('click', () => filter(topic, true));
    controls.append(button);
}
controls.hidden = false;
window.addEventListener('popstate', sync);
window.addEventListener('hashchange', sync);
sync();
