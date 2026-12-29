import { exactKeys } from './verification-format.js';

// Only this tab's own compact JSON representation is accepted. Remove even
// rejected entries, and fail closed on duplicate fields or invalid timestamps.
export function readTransfer(text, payload, timestamp, maxBytes, now = Date.now()) {
    if (!text || typeof text !== 'string' || text.length > maxBytes ||
        new TextEncoder().encode(text).length > maxBytes) throw new Error('Missing transfer');
    const packet = JSON.parse(text);
    if (!exactKeys(packet, [payload, timestamp]) || JSON.stringify(packet) !== text) throw new Error('Invalid transfer');
    const saved = packet[timestamp];
    if (!Number.isSafeInteger(saved) || saved > now || now - saved > 300000) throw new Error('Expired transfer');
    return packet[payload];
}
