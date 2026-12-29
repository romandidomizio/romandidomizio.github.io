import { copyLink } from './lab-ui.js';

// Never share unrelated queries, text input or a visitor's comparison.
const canonical = document.querySelector('link[rel="canonical"]');
if (canonical) {
    for (const button of document.querySelectorAll('.copy-page')) {
        copyLink(button, () => canonical.href);
        button.hidden = false;
    }
}
