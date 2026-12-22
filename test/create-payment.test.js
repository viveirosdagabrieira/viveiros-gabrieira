// Run: node --test test/create-payment.test.js   (Stripe is faked: nothing leaves this computer)
const test = require('node:test');
const assert = require('node:assert');
const Module = require('node:module');

const calls = [];
const load = Module._load;
Module._load = function (name, ...rest) {
  if (name === 'stripe') return () => ({ paymentIntents: { create: async (a) => { calls.push(a); return { client_secret: 'cs' }; } } });
  return load.call(this, name, ...rest);
};
const { handler } = require('../netlify/functions/create-payment.js');
const products = require('../netlify/lib/pricing.js').loadProducts();

const all = [...products.values()];
const sellable = all.filter((p) => !p.esgotado && !p.consulta);
const vine = sellable.find((p) => p.cat.startsWith('uva-'));
const [tree, tree2] = sellable.filter((p) => !p.cat.startsWith('uva-'));
const customer = { name: 'Teste', email: 't@example.com', phone: '9', address: 'Rua', postalCode: '3000-000', city: 'C', district: 'C' };
const pay = async (amount, items) => {
  calls.length = 0;
  const res = await handler({ httpMethod: 'POST', body: JSON.stringify({ amount, items, customer }) });
  return { status: res.statusCode, body: JSON.parse(res.body), charged: calls[0] };
};
const total = (lines, ship) => (lines.reduce((s, [p, q]) => s + p.price * q, 0) + ship).toFixed(2);
const items = (lines) => lines.map(([p, q]) => ({ id: p.id, name: p.name, qty: q, price: p.price }));

test('honest orders are charged the shown total', async () => {
  for (const [lines, ship] of [[[[tree, 1]], 7], [[[tree, 5]], 7], [[[tree, 6]], 12], [[[tree, 4], [tree2, 6]], 12], [[[vine, 25]], 5], [[[vine, 2], [tree, 1]], 7]]) {
    const r = await pay(total(lines, ship), items(lines));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.charged.amount, Math.round(Number(total(lines, ship)) * 100));
  }
});
test('every plant on sale can be bought', async () => {
  for (const p of sellable) assert.equal((await pay(total([[p, 1]], p.cat.startsWith('uva-') ? 5 : 7), items([[p, 1]]))).status, 200, p.name);
});
test('tampered and impossible orders never reach Stripe', async () => {
  const soldOut = all.find((p) => p.esgotado), onRequest = all.find((p) => p.consulta);
  const bad = {
    'changed total': ['0.50', items([[tree, 10]])],
    'changed total and item price': ['7.01', [{ id: tree.id, name: tree.name, qty: 1, price: 0.01 }]],
    'negative quantity': ['1.00', [...items([[tree, 2]]), { id: tree2.id, qty: -1 }]],
    'fraction': ['8.00', [{ id: tree.id, qty: 0.1 }]],
    'unknown plant': ['7.00', [{ id: 99999, qty: 1 }]],
    'repeated plant': [total([[tree, 2]], 7), [...items([[tree, 1]]), ...items([[tree, 1]])]],
    'sold out': [total([[soldOut, 1]], 7), items([[soldOut, 1]])],
    'price on request': ['7.00', items([[onRequest, 1]])],
    '11 trees': [total([[tree, 11]], 12), items([[tree, 11]])],
    '26 vines': [total([[vine, 26]], 5), items([[vine, 26]])],
    'amount is not a number': ['abc', items([[tree, 1]])],
  };
  for (const [name, [amount, list]] of Object.entries(bad)) {
    const r = await pay(amount, list);
    assert.equal(r.status, 400, name);
    assert.equal(r.charged, undefined, name);
  }
});
test('Stripe metadata keeps the shape the shipping and invoicing routines read', async () => {
  const { charged } = await pay(total([[tree, 2]], 7), items([[tree, 2]]));
  assert.deepEqual(charged.metadata, {
    customer_name: 'Teste', customer_email: 't@example.com', customer_phone: '9', customer_address: 'Rua',
    customer_postal_code: '3000-000', customer_city: 'C', customer_district: 'C',
    items: JSON.stringify([`${tree.name} x2`]),
    items_ids: JSON.stringify([{ IdProduct: `VG${tree.id}`, Qty: 2, Price: tree.price }]),
    total_amount: total([[tree, 2]], 7),
  });
});
