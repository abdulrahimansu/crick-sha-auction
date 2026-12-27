'use strict';

const crypto = require('node:crypto');
const { collection } = require('./db');
const { HttpError } = require('./errors');

const CURRENCY = 'INR';
const defaults = [
  { id: 'face-pack', name: 'Face Pack', category: 'Skin care', description: 'Face pack powder', pricePaise: 25000, active: true, image: 0 },
  { id: 'menthe-leha', name: 'Menthe Leha', category: 'Traditional products', description: 'Menthe Leha', pricePaise: 35000, active: true, image: 1 },
  { id: 'protein-powder', name: 'Protein Powder', category: 'Pantry', description: 'Protein powder blend', pricePaise: 55000, active: true, image: 2 }
];
const statuses = ['New', 'Confirmed', 'Dispatched', 'Completed', 'Cancelled'];
const check = (condition, message, status = 400) => { if (!condition) throw new HttpError(status, message); };
const text = (value, max, label, required = true) => {
  check(value === undefined || typeof value === 'string', `Invalid ${label}.`);
  const s = (value || '').trim();
  check((!required || s.length > 0) && s.length <= max, `Enter a valid ${label} (up to ${max} characters).`);
  return s;
};

async function catalog(includeInactive = false) {
  const config = await (await collection('snackify_settings')).findOne({ _id: 'catalog' });
  const products = defaults.map(p => {
    const saved = config?.products?.find(x => x.id === p.id);
    // Earlier settings stored OMR baisa. Keep product text and availability, but use
    // the new INR sample price until an INR price is explicitly saved.
    return saved ? { ...p,
      pricePaise: config.currency === CURRENCY && Number.isInteger(saved.pricePaise) && saved.pricePaise > 0 ? saved.pricePaise : p.pricePaise,
      description: typeof saved.description === 'string' ? saved.description : p.description,
      active: typeof saved.active === 'boolean' ? saved.active : p.active } : { ...p };
  });
  return { currency: CURRENCY, products: includeInactive ? products : products.filter(p => p.active) };
}

async function saveCatalog(body) {
  check(body?.currency === CURRENCY, 'Refresh the page to edit prices in Indian rupees.', 409);
  check(Array.isArray(body?.products) && body.products.length === defaults.length, 'Provide all three products.');
  const products = defaults.map(p => {
    const items = body.products.filter(x => x?.id === p.id);
    check(items.length === 1, 'Invalid product list.');
    const item = items[0];
    check(Number.isInteger(item.pricePaise) && item.pricePaise > 0 && item.pricePaise <= 10000000, 'Price must be between Rs. 0.01 and Rs. 100,000.');
    check(typeof item.active === 'boolean', 'Invalid product availability.');
    return { id: p.id, pricePaise: item.pricePaise, active: item.active, description: text(item.description, 180, 'description', false) };
  });
  await (await collection('snackify_settings')).updateOne({ _id: 'catalog' }, { $set: { currency: CURRENCY, products, updatedAt: new Date() } }, { upsert: true });
  return catalog(true);
}

function receipt(doc) {
  // Existing OMR receipts retain their currency and original amount.
  return { orderNumber: doc.orderNumber, currency: doc.currency, status: doc.status,
    ...(doc.currency === CURRENCY ? { totalPaise: doc.totalPaise } : { totalBaisa: doc.totalBaisa }) };
}

async function createOrder(body) {
  check(body && typeof body === 'object', 'Invalid order.');
  check(body.currency === CURRENCY, 'Prices are now in Indian rupees. Reload the shop before placing an order.', 409);
  const requestId = text(body.requestId, 36, 'request reference');
  check(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId), 'Invalid order reference.');
  const customer = {
    name: text(body.name, 100, 'name'),
    phone: text(body.phone, 30, 'phone number'),
    address: text(body.address, 300, 'delivery address'),
    note: text(body.note, 300, 'order note', false)
  };
  check(/^\+?[\d\s()-]+$/.test(customer.phone) && customer.phone.replace(/\D/g, '').length >= 7 && customer.phone.replace(/\D/g, '').length <= 15, 'Enter a valid phone or WhatsApp number.');
  check(Array.isArray(body.items) && body.items.length >= 1 && body.items.length <= defaults.length, 'Select at least one product.');
  const seen = new Set();
  const requested = body.items.map(line => {
    check(line && defaults.some(p => p.id === line.id) && !seen.has(line.id), 'Invalid product selection.');
    seen.add(line.id);
    check(Number.isInteger(line.quantity) && line.quantity >= 1 && line.quantity <= 20, 'Quantity must be 1–20 per product.');
    check(Number.isInteger(line.pricePaise) && line.pricePaise > 0, 'Refresh the product prices and try again.');
    return { id: line.id, quantity: line.quantity, pricePaise: line.pricePaise };
  }).sort((a,b) => a.id.localeCompare(b.id));
  // Idempotency prevents a network timeout or double submission from creating a second order.
  const fingerprint = crypto.createHash('sha256').update(JSON.stringify({ customer, requested })).digest('hex');
  const orders = await collection('snackify_orders');
  const existing = await orders.findOne({ _id: requestId });
  if (existing) {
    check(existing.fingerprint === fingerprint, 'This order reference was already used. Please start a new order.', 409);
    return receipt(existing);
  }
  const { products } = await catalog();
  const items = requested.map(line => {
    const p = products.find(x => x.id === line.id);
    check(p, 'A product is no longer available. Refresh your basket.', 409);
    check(p.pricePaise === line.pricePaise, 'A product price has changed. Refresh your basket before placing the order.', 409);
    return { id: p.id, name: p.name, quantity: line.quantity, pricePaise: p.pricePaise, lineTotalPaise: p.pricePaise * line.quantity };
  });
  const now = new Date();
  const doc = { _id: requestId, orderNumber: 'SNK-' + crypto.randomBytes(6).toString('hex').toUpperCase(),
    fingerprint, customer, items, totalPaise: items.reduce((sum, line) => sum + line.lineTotalPaise, 0),
    currency: CURRENCY, status: 'New', unread: true, createdAt: now, updatedAt: now };
  try { await orders.insertOne(doc); }
  catch (error) {
    if (error.code !== 11000) throw error;
    const prior = await orders.findOne({ _id: requestId });
    check(prior && prior.fingerprint === fingerprint, 'This order reference was already used.', 409);
    return receipt(prior);
  }
  return receipt(doc);
}

async function summary() {
  const orders = await collection('snackify_orders');
  const grouped = await orders.aggregate([{ $group: { _id: '$status', count: { $sum: 1 }, unread: { $sum: { $cond: ['$unread', 1, 0] } } } }]).toArray();
  const counts = Object.fromEntries(statuses.map(s => [s, 0]));
  let unread = 0;
  for (const row of grouped) { if (statuses.includes(row._id)) counts[row._id] = row.count; unread += row.unread; }
  return { unread, counts, total: Object.values(counts).reduce((a,b) => a+b, 0) };
}

async function listOrders(status, page) {
  const orders = await collection('snackify_orders');
  const filter = status === 'Unread' ? { unread: true } : statuses.includes(status) ? { status } : {};
  const safePage = Math.min(10000, Math.max(1, Number.isInteger(Number(page)) ? Number(page) : 1));
  const pageSize = 40;
  const [rows, total] = await Promise.all([
    orders.find(filter, { projection: { fingerprint: 0 } }).sort({ createdAt: -1, _id: -1 }).skip((safePage - 1) * pageSize).limit(pageSize).toArray(),
    orders.countDocuments(filter)
  ]);
  return { orders: rows, total, page: safePage, pageSize };
}

async function updateOrder(id, body) {
  check(body && typeof body === 'object', 'Invalid update.');
  const changes = {};
  if (body.status !== undefined) {
    check(statuses.includes(body.status), 'Invalid order status.');
    changes.status = body.status;
    changes.unread = false;
  }
  if (body.read === true) changes.unread = false;
  check(Object.keys(changes).length > 0, 'No changes supplied.');
  changes.updatedAt = new Date();
  const result = await (await collection('snackify_orders')).updateOne({ _id: id }, { $set: changes });
  check(result.matchedCount === 1, 'Order not found.', 404);
  return { saved: true };
}

module.exports = { catalog, saveCatalog, createOrder, summary, listOrders, updateOrder };
