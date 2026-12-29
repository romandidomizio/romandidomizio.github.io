import { copyLink } from './lab-ui.js';

// Never share unrelated queries, text input or a visitor's comparison.
const canonical = document.querySelector('link[rel="canonical"]');
if (canonical) {
    for (const button of document.querySelectorAll('.copy-page')) {
        copyLink(button, () => canonical.href);
        button.hidden = false;
    }
}

// Native summaries remain available when this enhancement is absent.
function revealDecision() {
    const item = document.getElementById(location.hash.slice(1));
    if (item?.matches('.note-decisions details')) item.open = true;
}
if (document.querySelector('.note-decisions')) {
    revealDecision();
    addEventListener('hashchange', revealDecision);
}
