import { exportAssessment, importAssessment } from './verification-engine.js';

const name = 'nightfall-transfer-v1';
const ttl = 5 * 60 * 1000;
export function openReport(assessment) {
    // Only transfer after a deliberate action. Use no records or IDs in the URL.
    const bundle = JSON.stringify({ saved: Date.now(), data: exportAssessment(assessment) });
    sessionStorage.setItem(name, bundle);
    if (sessionStorage.getItem(name) !== bundle) throw new Error('Storage unavailable');
    location.assign('/report.html?from=verification');
}
export function takeAssessment() {
    if (new URLSearchParams(location.search).get('from') !== 'verification') return null;
    history.replaceState(null, '', location.pathname);
    const text = sessionStorage.getItem(name);
    sessionStorage.removeItem(name);
    if (!text || text.length > 140000) throw new Error('Missing transfer');
    const value = JSON.parse(text);
    const age = Date.now() - value.saved;
    if (!Number.isSafeInteger(value.saved) || age < 0 || age > ttl) throw new Error('Expired transfer');
    return importAssessment(value.data);
}
