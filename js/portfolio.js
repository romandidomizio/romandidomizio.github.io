// Only the public articles in the generated library can enter a save.
// In particular, don't serialize the browser's DOM, URL or session storage.
import { intro, pages, end } from './portfolio-library.js?v=beb3ab36c2a4';

const controls = document.querySelector('#selection');
const boxes = [...controls.querySelectorAll('input[type=checkbox]')];
const articles = boxes.map(box => document.getElementById('sheet-' + box.value));
const print = document.querySelector('#print-cases');
const save = document.querySelector('#html-cases');
const message = document.querySelector('#save-notice');
const select = () => boxes.filter(box => box.checked).map(box => box.value);

function preview() {
    const count = select().length;
    for (const [i, article] of articles.entries()) article.hidden = !boxes[i].checked;
    print.disabled = save.disabled = count === 0;
    document.querySelector('.packet-jump').hidden = count === 0;
    document.querySelector('.packet-back').hidden = count === 0;
    message.textContent = '';
    document.querySelector('#case-count').textContent = count
        ? `${count} ${count === 1 ? 'case' : 'cases'} selected`
        : 'Choose at least one case to preview or save.';
}

function changeSelection() {
    preview();
    // Resetting a set or deselecting its bookmarked case must also retire
    // the fragment, or reloading the page silently adds that case again.
    if (!articles.some(article => article.hidden && '#' + article.id === location.hash)) return;
    try {
        history.replaceState(history.state, '', location.pathname + location.search);
    } catch { /* Local file viewers can restrict history changes. */ }
}

function revealLink() {
    const index = articles.findIndex(article => '#' + article.id === location.hash);
    if (index === -1 || boxes[index].checked) return;
    boxes[index].checked = true;
    preview();
    articles[index].scrollIntoView();
}

function offerFile() {
    const selection = select();
    if (!selection.length) return;
    try {
        const content = selection.map(key => pages[key]);
        if (content.some(page => typeof page !== 'string')) throw new Error('Unknown case');
        const body = content.join('').replace('<strong>Roman Di Domizio</strong>', '<h1>$&</h1>');
        const blob = new Blob([intro, body, end], { type: 'text/html;charset=utf-8' });
        const link = document.createElement('a');
        link.download = 'Roman-Di-Domizio-Portfolio.html';
        link.href = URL.createObjectURL(blob);
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
        link.click();
        message.textContent = 'Check your downloads for the HTML file. You can also use Print to save a PDF.';
    } catch {
        message.textContent = 'This browser couldn’t prepare the HTML file. Print or save as PDF instead.';
    }
}

function enableSelection() {
    if (articles.some(page => !page) || boxes.some(box => !Object.hasOwn(pages, box.value))) return;
    controls.addEventListener('change', changeSelection);
    document.querySelector('#all-cases').addEventListener('click', () => {
        for (const box of boxes) box.checked = true;
        preview();
    });
    document.querySelector('#reset-cases').addEventListener('click', () => {
        for (const box of boxes) box.checked = box.defaultChecked;
        changeSelection();
    });
    save.addEventListener('click', offerFile);
    print.addEventListener('click', () => {
        if (select().length) window.print();
    });
    window.addEventListener('hashchange', revealLink);
    window.addEventListener('pageshow', () => {
        preview();
        revealLink();
    });
    controls.hidden = false;
    preview();
    revealLink();
}

enableSelection();
