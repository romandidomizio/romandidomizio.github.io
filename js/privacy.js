import { hasService } from './assistant-client.js';

// Report the site configuration without contacting a provider on this page.
if (hasService) {
    const status = document.getElementById('provider-state');
    status.textContent = 'If a separate Send button appears, check the named provider and the data it will receive before choosing it.';
}
