// The mailto link and readable address work without clipboard access or JavaScript.
const address = document.querySelector('#contact-email');
const copyButton = document.querySelector('#copy-email');
const message = document.querySelector('#copy-result');

if (address && copyButton && message) {
    let reset;
    copyButton.hidden = false;
    copyButton.addEventListener('click', async () => {
        clearTimeout(reset);
        const label = copyButton.querySelector('span');
        try {
            await navigator.clipboard.writeText(address.textContent.trim());
            label.textContent = 'Copied';
            message.className = 'hm-sr-only';
            message.textContent = 'Email address copied to clipboard.';
            reset = setTimeout(() => {
                label.textContent = 'Copy';
                message.textContent = '';
            }, 3000);
        } catch {
            // Keep the address selected for a manual copy when access is denied.
            const range = document.createRange();
            range.selectNodeContents(address);
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
            label.textContent = 'Copy';
            message.className = 'hm-copy-help';
            message.textContent = 'Use your device’s Copy command on the selected email address.';
        }
    });
}
