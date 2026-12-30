import test from 'node:test';
import assert from 'node:assert/strict';
import { addItem, priceCheck } from '../js/price.js';

test('price validation preserves an explicit zero at the form boundary', () => {
    for (const text of ['', ' ', '-1', '0.', '0.0', '.00', '5e1','10.000','1x']) assert(!priceCheck(text).form);
    assert.equal(priceCheck('').parsed, 0);
    for (const text of ['0','0.00']) assert.equal(priceCheck(text).cents, 0);
    assert.equal(priceCheck('0.29').cents, 29);
    assert.equal(priceCheck('1000').cents, null);
    assert.throws(() => priceCheck('1'.repeat(11)));
});
test('same ID increments, different ID adds, amount cannot silently change', () => {
    const before = addItem([], 'tomato', 0);
    const updated = addItem(addItem(before, 'tomato', 0), 'basil', 0);
    assert.equal(before[0].quantity, 1);
    assert.equal(updated.length, 2);
    assert.equal(updated[0].quantity, 2);
    assert.throws(() => addItem(before, 'tomato', 250));
    assert.throws(() => addItem(before, 'basil', -1));
    assert.throws(() => addItem([{ id: 'basil', cents: 0, quantity: 10 }], 'basil', 0));
});
