'use strict';
const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2 });
const money = paise => inr.format(paise / 100);
const bag = new Map();
let products = [], toastTimer, submitting = false, requestId = null, lastPayload = '';
try {
  for (const [id, q] of JSON.parse(sessionStorage.getItem('snackify-bag') || '[]')) {
    if (typeof id === 'string' && Number.isInteger(q) && q > 0 && q <= 20) bag.set(id, q);
  }
} catch { /* storage unavailable */ }
const dialog = $('cart-dialog');
const form = $('checkout');
const product = id => products.find(p => p.id === id);
const entries = () => [...bag].map(([id, quantity]) => ({ product: product(id), quantity })).filter(x => x.product);
const total = () => entries().reduce((sum,x) => sum + x.quantity * x.product.pricePaise, 0);

async function request(url, options = {}) {
  const res = await fetch(url, { cache:'no-store', ...options, headers:{Accept:'application/json', ...(options.body ? {'Content-Type':'application/json'} : {})} });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || 'Unable to connect. Please try again.'); e.status = res.status; throw e; }
  return data;
}
function toast(message) {
  $('store-toast').textContent = message; $('store-toast').classList.add('visible');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => $('store-toast').classList.remove('visible'), 2500);
}
function updateCount() {
  $('cart-count').textContent = entries().reduce((n,x) => n+x.quantity,0);
  try { sessionStorage.setItem('snackify-bag', JSON.stringify([...bag])); } catch {}
}
async function loadProducts() {
  try {
    const catalog = await request('/api/snackify/products');
    if (catalog.currency !== 'INR') throw new Error('The shop prices have changed. Please reload the page.');
    products = catalog.products || [];
    for (const id of bag.keys()) if (!product(id)) bag.delete(id);
    updateCount(); renderProducts(); if(dialog.open && $('order-success').hidden) renderCart();
  } catch (e) {
    $('products-grid').innerHTML = `<div class="loading"><p>${esc(e.message)}</p><button type="button" id="retry-products" class="button">Retry</button></div>`;
    $('retry-products').onclick = loadProducts;
  }
}
function productPhoto(p,thumb=false) {
  const classes='product-image'+(thumb?' cart-thumb':'');
  if(p.hasPhoto) return `<div class="${classes} custom-photo"><img loading="lazy" alt="${esc(p.name)}" src="/api/snackify/photo/${encodeURIComponent(p.id)}?v=${Number(p.photoVersion)||0}"></div>`;
  if([0,1,2].includes(p.image)) return `<div role="img" aria-label="Illustrative ${esc(p.name)} packaging" class="${classes}" data-image="${p.image}"></div>`;
  return `<div class="${classes} product-placeholder" aria-label="${esc(p.name)}">${esc(thumb?p.name.slice(0,2).toUpperCase():p.name)}</div>`;
}
function renderProducts() {
  $('products-grid').innerHTML = products.length ? products.map(p => `
    <article class="product-card">
      ${productPhoto(p)}
      <div class="product-body"><p class="product-category">${esc(p.category)}</p>
        <h3 class="product-name">${esc(p.name)}</h3><p class="product-description">${esc(p.description)}</p>
        <div class="product-bottom"><span class="price">${money(p.pricePaise)}</span>
          <button class="button primary" type="button" data-add="${esc(p.id)}">Add to bag <span aria-hidden="true">+</span></button></div>
      </div>
    </article>`).join('') : '<p class="loading">No products are currently available. Please check back later.</p>';
}
function change(id, delta) {
  if(submitting || !product(id)) return;
  const current = bag.get(id) || 0, next = current + delta;
  if(next > 20) { toast('Maximum 20 per product.'); return; }
  if(next <= 0) bag.delete(id); else bag.set(id,next);
  updateCount(); if(dialog.open) renderCart();
  if(delta > 0 && !dialog.open) toast(product(id).name + ' added to your bag.');
}
function renderCart() {
  const list = entries();
  $('order-success').hidden = true; form.hidden = !list.length;
  $('checkout-error').hidden = true;
  $('cart-content').innerHTML = list.length ? list.map(({product:p,quantity:q}) => `
  <div class="cart-item">${productPhoto(p,true)}
    <div class="cart-item-details"><strong>${esc(p.name)}</strong><small>${money(p.pricePaise*q)}</small></div>
    <div class="qty"><button type="button" aria-label="Remove one ${esc(p.name)}" data-change="${esc(p.id)}" data-delta="-1">−</button><span>${q}</span><button type="button" aria-label="Add one ${esc(p.name)}" data-change="${esc(p.id)}" data-delta="1">+</button></div></div>`).join('') +
    `<div class="cart-total"><span>Items subtotal</span><strong>${money(total())}</strong></div>`
    : '<div class="cart-empty"><h3>Your bag is empty</h3><p>Choose a product to get started.</p><button type="button" id="browse" class="button">Browse products</button></div>';
  if ($('browse')) $('browse').onclick = () => {dialog.close(); location.hash = 'products';};
}
$('products-grid').addEventListener('click',event => {const b=event.target.closest('[data-add]'); if(b) change(b.dataset.add,1);});
$('cart-content').addEventListener('click',event => {const b=event.target.closest('[data-change]'); if(b) change(b.dataset.change,Number(b.dataset.delta));});
$('cart-button').onclick = () => {renderCart(); dialog.showModal();};
$('close-cart').onclick = () => {if(!submitting) dialog.close();};
dialog.addEventListener('cancel',event=>{if(submitting) event.preventDefault();});
$('continue-shopping').onclick = () => {dialog.close(); location.hash='products';};

function uuid() {
  if(crypto.randomUUID) return crypto.randomUUID();
  const b=crypto.getRandomValues(new Uint8Array(16)); b[6]=(b[6]&15)|64; b[8]=(b[8]&63)|128;
  const h=[...b].map(x=>x.toString(16).padStart(2,'0')).join('');
  return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-');
}
form.addEventListener('submit',async event=>{
  event.preventDefault(); if(submitting || !entries().length) return;
  const info = Object.fromEntries(new FormData(form));
  const payload = {currency:'INR',name:info.name,phone:info.phone,address:info.address,note:info.note,items:entries().map(({product:p,quantity})=>({id:p.id,quantity,pricePaise:p.pricePaise})).sort((a,b)=>a.id.localeCompare(b.id))};
  const key = JSON.stringify(payload); if(key!==lastPayload || !requestId){requestId=uuid();lastPayload=key;}
  submitting=true; $('submit-order').disabled=true; $('submit-order').textContent='Submitting…'; $('checkout-error').hidden=true;
  for(const field of [...form.elements]) field.disabled=true;
  document.querySelectorAll('.qty button').forEach(b=>b.disabled=true);
  try {
    const result=await request('/api/snackify/orders',{method:'POST',body:JSON.stringify({...payload,requestId})});
    bag.clear(); updateCount(); form.reset(); form.hidden=true; $('cart-content').innerHTML='';
    $('receipt').textContent=result.orderNumber; $('receipt-total').textContent='Items subtotal: '+money(result.totalPaise);
    $('order-success').hidden=false; requestId=null; lastPayload='';
  } catch(e) {
    if(e.status===409) await loadProducts();
    $('checkout-error').textContent=e.message; $('checkout-error').hidden=false;
  } finally {
    submitting=false; for(const field of [...form.elements]) field.disabled=false;
    document.querySelectorAll('.qty button').forEach(b=>b.disabled=false);
    $('submit-order').textContent='Place order';
  }
});
loadProducts();
