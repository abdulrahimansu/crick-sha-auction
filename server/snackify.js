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
const paymentStatuses = ['Unpaid', 'Paid', 'Refunded'];
const MAX_PRODUCTS = 50;
const validProductId = id => typeof id==='string' && /^[a-z0-9-]{1,64}$/.test(id);
const check = (condition, message, status = 400) => { if (!condition) throw new HttpError(status, message); };
const text = (value, max, label, required = true) => {
  check(value === undefined || typeof value === 'string', `Invalid ${label}.`);
  const s = (value || '').trim();
  check((!required || s.length > 0) && s.length <= max, `Enter a valid ${label} (up to ${max} characters).`);
  return s;
};

function productsFrom(config) {
  const saved = Array.isArray(config?.products) ? config.products : [];
  const merged = defaults.map(p => {
    const item = saved.find(x => x.id === p.id);
    if (!item) return {...p};
    return {...p,
      name: typeof item.name === 'string' ? item.name : p.name,
      category: typeof item.category === 'string' ? item.category : p.category,
      description: typeof item.description === 'string' ? item.description : p.description,
      // Keep legacy OMR descriptions and availability, never convert old baisa into INR prices.
      pricePaise: config.currency === CURRENCY && Number.isInteger(item.pricePaise) && item.pricePaise > 0 ? item.pricePaise : p.pricePaise,
      active: typeof item.active === 'boolean' ? item.active : p.active};
  });
  if (config?.currency === CURRENCY) for (const p of saved) {
    if (validProductId(p.id) && !merged.some(x=>x.id===p.id) && typeof p.name==='string' &&
        Number.isInteger(p.pricePaise) && p.pricePaise>0) {
      merged.push({id:p.id,name:p.name,category:p.category||'Other',description:p.description||'',pricePaise:p.pricePaise,active:p.active===true,image:null});
    }
  }
  return merged;
}
async function catalog(includeInactive = false) {
  const config = await (await collection('snackify_settings')).findOne({ _id: 'catalog' });
  const photos = await (await collection('snackify_product_photos')).find({}, {projection:{_id:1,updatedAt:1}}).toArray();
  const photoMap = new Map(photos.map(p=>[p._id,p.updatedAt]));
  const products = productsFrom(config).map(p=>({...p,hasPhoto:photoMap.has(p.id),
    photoVersion:photoMap.get(p.id)?.getTime?.() || 0}));
  return { currency: CURRENCY, ...(includeInactive ? {revision:config?.revision || null}:{}), products: includeInactive ? products : products.filter(p => p.active) };
}

async function saveCatalog(body) {
  check(body?.currency === CURRENCY, 'Refresh the page to edit prices in Indian rupees.', 409);
  check(Array.isArray(body.products) && body.products.length>=defaults.length && body.products.length<=MAX_PRODUCTS,'Provide between 3 and 50 products.');
  const table=await collection('snackify_settings');
  const old=await table.findOne({_id:'catalog'});
  const oldProducts=productsFrom(old);
  check(body.revision === (old?.revision || null), 'The catalog has changed. Refresh products and try again.',409);
  const seen=new Set();
  const products=body.products.map(item=>{
    check(item && typeof item==='object','Invalid product.');
    const previous=item.id ? oldProducts.find(p=>p.id===item.id) : null;
    check(!item.id || previous,'Invalid product reference.');
    const id=previous?.id || crypto.randomUUID();
    check(!seen.has(id),'Duplicate product reference.');seen.add(id);
    check(Number.isInteger(item.pricePaise) && item.pricePaise>0 && item.pricePaise<=10000000,'Price must be between Rs. 0.01 and Rs. 100,000.');
    check(typeof item.active==='boolean','Invalid product availability.');
    return {id,name:text(item.name ?? previous?.name,80,'product name'),
      category:text(item.category ?? previous?.category ?? 'Other',50,'category'),
      pricePaise:item.pricePaise,active:item.active,description:text(item.description,180,'description',false)};
  });
  check(oldProducts.every(p=>seen.has(p.id)),'Existing products cannot be deleted; mark them unavailable instead.');
  const next={revision:crypto.randomUUID(),currency:CURRENCY,products,updatedAt:new Date()};
  if(!old){
    try { await table.insertOne({_id:'catalog',...next}); } catch(e) { if(e.code===11000) throw new HttpError(409,'Catalog changed. Refresh and try again.'); throw e; }
  } else {
    const result=await table.updateOne({_id:'catalog',revision:old.revision || null},{$set:next});
    check(result.matchedCount===1,'Catalog changed. Refresh and try again.',409);
  }
  return catalog(true);
}

async function savePhoto(id,body) {
  const config=await (await collection('snackify_settings')).findOne({_id:'catalog'});
  check(productsFrom(config).some(p=>p.id===id),'Product not found.',404);
  check(typeof body?.photo==='string' && body.photo.length<=330000,'Upload a photo up to 240 KB.');
  const match=/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(body.photo);
  check(match,'Upload a JPEG, PNG or WebP photo.');
  const bytes=Buffer.from(match[2],'base64');
  const jpeg=bytes.length>3 && bytes[0]===255 && bytes[1]===216 && bytes[2]===255;
  const png=bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  const webp=bytes.subarray(0,4).toString()==='RIFF' && bytes.subarray(8,12).toString()==='WEBP';
  check(bytes.length<=240000 && ({jpeg,png,webp})[match[1]],'The photo is invalid or too large.');
  await (await collection('snackify_product_photos')).updateOne({_id:id},{$set:{contentType:'image/'+match[1],data:match[2],updatedAt:new Date()}},{upsert:true});
  return {saved:true};
}
async function photo(id) {
  check(validProductId(id),'Photo not found.',404);
  const doc=await (await collection('snackify_product_photos')).findOne({_id:id});
  check(doc && ['image/jpeg','image/png','image/webp'].includes(doc.contentType),'Photo not found.',404);
  return {contentType:doc.contentType,bytes:Buffer.from(doc.data,'base64')};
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
  check(Array.isArray(body.items) && body.items.length >= 1 && body.items.length <= MAX_PRODUCTS, 'Select at least one product.');
  const seen = new Set();
  const requested = body.items.map(line => {
    check(line && validProductId(line.id) && !seen.has(line.id), 'Invalid product selection.');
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
    currency: CURRENCY, status: 'New', paymentStatus: 'Unpaid', unread: true, createdAt: now, updatedAt: now };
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

async function listOrders(status, page, payment) {
  const orders = await collection('snackify_orders');
  const filter = status === 'Unread' ? { unread: true } : statuses.includes(status) ? { status } : {};
  if(paymentStatuses.includes(payment))filter.paymentStatus=payment==='Unpaid'?{$in:[null,'Unpaid']}:payment;
  const safePage = Math.min(10000, Math.max(1, Number.isInteger(Number(page)) ? Number(page) : 1));
  const pageSize = 40;
  const [rows, total] = await Promise.all([
    orders.find(filter, { projection: { fingerprint: 0 } }).sort({ createdAt: -1, _id: -1 }).skip((safePage - 1) * pageSize).limit(pageSize).toArray(),
    orders.countDocuments(filter)
  ]);
  return { orders: rows.map(o=>({...o,paymentStatus:paymentStatuses.includes(o.paymentStatus)?o.paymentStatus:'Unpaid'})), total, page: safePage, pageSize };
}

async function updateOrder(id, body, actor='owner') {
  check(body && typeof body === 'object', 'Invalid update.');
  const changes = {};
  if (body.status !== undefined) {
    check(statuses.includes(body.status), 'Invalid order status.');
    changes.status = body.status;
    changes.unread = false;
  }
  if (body.paymentStatus !== undefined) {
    check(paymentStatuses.includes(body.paymentStatus),'Invalid payment status.');
    changes.paymentStatus=body.paymentStatus;
    changes.paymentUpdatedAt=new Date();
    changes.paymentUpdatedBy=actor;
  }
  if (body.read === true) changes.unread = false;
  check(Object.keys(changes).length > 0, 'No changes supplied.');
  changes.updatedAt = new Date();
  changes.updatedBy=actor;
  const result = await (await collection('snackify_orders')).updateOne({ _id: id }, { $set: changes });
  check(result.matchedCount === 1, 'Order not found.', 404);
  return { saved: true };
}

module.exports = { catalog, saveCatalog, savePhoto, photo, createOrder, summary, listOrders, updateOrder };
