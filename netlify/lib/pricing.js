// Prices, stock state and shipping, computed on the server.
// The product list is read from index.html, the same file the shop shows, so a price changed there
// is the price charged. The browser only says which plants and how many.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

class OrderError extends Error {}

function readProducts(html) {
  const match = html.match(/const products = (\[[\s\S]*?\r?\n\]);/);
  if (!match) throw new Error('Product list not found in index.html');
  const products = vm.runInNewContext(match[1], {}, { timeout: 1000 });
  const byId = new Map(products.map((p) => [p.id, p]));
  if (byId.size === 0 || byId.size !== products.length) throw new Error('Product list is empty or has repeated ids');
  return byId;
}

function loadProducts() {
  // index.html is bundled with the function (included_files in netlify.toml).
  const roots = [process.env.LAMBDA_TASK_ROOT, process.cwd(), path.resolve(__dirname, '../..')].filter(Boolean);
  const file = roots.map((r) => path.join(r, 'index.html')).find((f) => fs.existsSync(f));
  if (!file) throw new Error('index.html is not bundled with the function');
  return readProducts(fs.readFileSync(file, 'utf8'));
}

const isVine = (p) => p.cat === 'uva-mesa' || p.cat === 'uva-vinho';

// Same rules as shipping() and addToCart() in index.html.
function priceOrder(items, products) {
  if (!Array.isArray(items) || items.length === 0) throw new OrderError('O cesto está vazio.');
  const seen = new Set();
  const lines = items.map((item) => {
    const p = products.get(item && item.id);
    if (!p || seen.has(p.id)) throw new OrderError('O cesto tem um produto inválido. Recarregue a página e tente novamente.');
    seen.add(p.id);
    if (!Number.isInteger(item.qty) || item.qty < 1) throw new OrderError(`Quantidade inválida: ${p.name}.`);
    if (p.esgotado) throw new OrderError(`${p.name} está esgotado.`);
    if (p.consulta || !(p.price > 0)) throw new OrderError(`${p.name} só está disponível sob consulta.`);
    return { id: p.id, name: p.name, qty: item.qty, price: p.price, vine: isVine(p) };
  });

  const units = lines.reduce((s, l) => s + l.qty, 0);
  const vinesOnly = lines.every((l) => l.vine);
  const max = vinesOnly ? 25 : 10;
  if (units > max) {
    throw new OrderError(vinesOnly ? 'Máximo de 25 pés de videira por encomenda.' : 'Máximo de 10 árvores por encomenda.');
  }
  const shippingCents = vinesOnly ? 500 : lines.some((l) => l.id === 113) ? 1200 : units <= 5 ? 700 : 1200;
  const totalCents = lines.reduce((s, l) => s + Math.round(l.price * 100) * l.qty, 0) + shippingCents;
  return { lines, totalCents };
}

module.exports = { OrderError, loadProducts, priceOrder, readProducts };
