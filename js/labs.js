import { byId, el } from './lab-ui.js';

const lists = [...document.querySelectorAll('[data-topics]')];
const tags = [...new Set(lists.flatMap(r => r.dataset.topics.split(' ')))];
const controls = byId('lab-filters');
const picker = byId('topic-picker');
const sections = document.querySelectorAll('.demo-group, .dir-section');
function filter(topic, push = false) {
    if (!tags.includes(topic)) topic = 'all';
    for (const item of lists) item.hidden = topic !== 'all' && !item.dataset.topics.split(' ').includes(topic);
    const shown = lists.filter(x => !x.hidden).length;
    byId('lab-count').textContent = (shown === lists.length ? shown : shown + ' of ' + lists.length) + ' demos';
    for (const section of sections) section.hidden = !section.querySelector('[data-topics]:not([hidden])');
    byId('hackcu').hidden = !['all', 'software'].includes(topic);
    picker.value = topic;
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
    filter(topic);
    // A direct link to a project, whole group or section takes precedence.
    if (target?.closest('[hidden]')) filter('all');
    if (target) target.scrollIntoView({ block: 'start', behavior: 'instant' });
}
for (const topic of ['all', ...tags]) {
    const label = topic === 'ai' ? 'AI' : topic[0].toUpperCase() + topic.slice(1);
    const button = el('button', { type: 'button', 'data-topic': topic }, label);
    button.addEventListener('click', () => filter(topic, true));
    controls.append(button);
    picker.append(new Option(label, topic));
}
picker.addEventListener('change', () => filter(picker.value, true));
byId('topic-field').hidden = controls.hidden = false;
window.addEventListener('popstate', sync);
window.addEventListener('hashchange', sync);
sync();
