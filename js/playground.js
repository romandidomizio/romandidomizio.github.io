import { addItem, itemLimit, priceCheck } from './price.js';
import { byId as get, download, el, table, labStep } from './lab-ui.js';
import { enableLabHeader } from './history.js';

enableLabHeader();
const input = get('price');
const prices = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const money = cents => cents === 0 ? 'Free' : prices.format(cents / 100);
let items = [];
function validate() {
    const { form, inBounds, cents, parsed } = priceCheck(input.value);
    const listed = items.find(i => i.id === 'tomato');
    const mismatch = listed && listed.cents !== cents;
    let result;
    if (!form) result = input.value ? 'The form rejects this format. Use 0 or a nonnegative amount like 2.50.' : 'The form requires a price.';
    else if (!inBounds) result = 'Valid form, above the demo limit of $999.99.';
    else if (mismatch) result = 'This bag already has a price in your cart. Reset before changing it.';
    else result = 'Form accepted · Price saved as ' + prices.format(parsed) + ' · Shown as ' + money(cents) + '.';
    get('price-result').replaceChildren(el('p', { class: 'lab-note' }, result));
    if (!form) {
        get('price-result').append(el('p', { class: 'lab-muted' }, 'No submission. The route’s conversion alone would give ' +
            (Number.isFinite(parsed) ? prices.format(parsed) : 'an invalid number') +
            (parsed < 0 ? ', below the data model minimum.' : '.')));
    }
    get('add-tomato').disabled = !inBounds || Boolean(mismatch);
}
function quantity(id, button, label) {
    const n = items.find(row => row.id === id)?.quantity ?? 0;
    const full = n >= itemLimit;
    label.textContent = n + ' in cart' + (full ? ' (max)' : '');
    // Keep keyboard focus on the button when it reaches the limit.
    if (full) button.setAttribute('aria-disabled', 'true');
    else button.removeAttribute('aria-disabled');
}
function render() {
    quantity('tomato', get('add-tomato'), get('bag-count'));
    quantity('basil', get('add-herbs'), get('basil-count'));
    const count = items.reduce((n, row) => n + row.quantity, 0);
    const total = items.reduce((n, row) => n + row.quantity * row.cents, 0);
    get('cart-summary').textContent = count ?
        `${count} ${count === 1 ? 'item' : 'items'} in ${items.length} ${items.length === 1 ? 'row' : 'rows'} · Total ${prices.format(total / 100)}` :
        'No items yet. The cart exists only on this page.';
    const full = items.filter(row => row.quantity === itemLimit);
    if (full.length) {
        const names = full.map(row => row.id === 'tomato' ? 'Tomatoes' : 'Basil').join(' and ');
        get('cart-summary').append(' · ' + names + ' at the limit of ' + itemLimit + '.');
    }
    get('cart-rows').replaceChildren(...(count ? [table('Cart contents', ['Listing','Each','Quantity'], items.map(i =>
        [i.id === 'tomato' ? 'Tomatoes' : 'Basil', money(i.cents), i.quantity]))] : []));
    get('cart-file').hidden = get('cart-export').hidden = !count;
}
function add(id, cents) {
    if (items.some(row => row.id === id && row.quantity >= itemLimit)) return;
    try {
        items = addItem(items, id, cents);
        render();
        labStep();
    } catch (error) {
        get('cart-summary').textContent = error.message;
    }
}
get('price-note').hidden = true;
get('price-demo').hidden = get('cart-reset').hidden = false;
input.addEventListener('input', validate);
for (const b of document.querySelectorAll('[data-price]')) b.addEventListener('click', () => {
    input.value = b.dataset.price;
    validate();
});
get('add-tomato').addEventListener('click', () => add('tomato', priceCheck(input.value).cents));
get('add-herbs').addEventListener('click', () => add('basil', 0));
get('cart-reset').addEventListener('click', () => { input.value = '0.00'; items = []; validate(); render(); });
get('cart-export').addEventListener('click', () => download('garden-cart.json', {
    schema: 'sugar-exercise/1', mode: 'Independent local simulation', origin: 'Fictional listings', currency: 'USD', items
}));
validate();
