import { exportAssessment, importAssessment } from './verification-engine.js';

import { readTransfer } from './tab-transfer.js';

const name = 'nightfall-transfer-v1';

export function openReport(assessment) {
    // Only transfer after a deliberate action. Use no records or IDs in the URL.
    const bundle = JSON.stringify({ saved: Date.now(), data: exportAssessment(assessment) });
    sessionStorage.setItem(name, bundle);
    if (sessionStorage.getItem(name) !== bundle) throw new Error('Storage unavailable');
    location.assign('/report.html?from=verification');
}
export function takeAssessment() {
    const origins = new URLSearchParams(location.search).getAll('from');
    if (!origins.includes('verification')) return null;
    history.replaceState(null, '', location.pathname);
    const text = sessionStorage.getItem(name);
    sessionStorage.removeItem(name);
    if (origins.length !== 1) throw new Error('Ambiguous transfer');
    return importAssessment(readTransfer(text, 'data', 'saved', 140000));
}
