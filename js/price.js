// Mirror the published form's price rule. Bounds belong only to this exercise.
export function priceCheck(input) {
    if (typeof input !== 'string' || input.length > 10) throw new RangeError('Use a short price');
    const form = /^[0-9]+(?:\.[0-9]{2})?$/.test(input);
    const parsed = Number.parseFloat(input) || 0;
    const inBounds = form && parsed <= 999.99;
    const cents = inBounds ? Math.round(parsed * 100) : null;
    return { form, parsed, inBounds, cents };
}

export const itemLimit = 10;

export function addItem(cart, id, cents) {
    if (!['basil','tomato'].includes(id) || !Number.isInteger(cents) || cents < 0 || cents > 99999 ||
        (id === 'basil' && cents !== 0)) throw new TypeError('Choose a valid listing.');
    const existing = cart.find(row => row.id === id);
    if (!existing) return [...cart, { id, cents, quantity: 1 }];
    if (existing.quantity >= itemLimit) throw new RangeError('Ten per item in this demo.');
    if (existing.cents !== cents) throw new RangeError('Reset before changing the listing price.');
    return cart.map(row => row.id === id ? { ...row, quantity: row.quantity + 1 } : row);
}
