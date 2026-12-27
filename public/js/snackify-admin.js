'use strict';
const $=id=>document.getElementById(id);
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const inr=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:0,maximumFractionDigits:2});
const money=paise=>inr.format(paise/100);
// Never reprice historical orders: old orders still show OMR with three decimal places.
const orderMoney=(order,paise,baisa)=>order.currency==='INR' ? money(paise) : 'OMR '+(baisa/1000).toFixed(3);
const statuses=['New','Confirmed','Dispatched','Completed','Cancelled'];
let page=1, activeTab='orders', loading=false, updating=false, unreadBefore=null, timer, toastTimer, products=[];
async function request(url,options={}) {
  const res=await fetch(url,{cache:'no-store',...options,headers:{Accept:'application/json',...(options.body?{'Content-Type':'application/json'}:{})}});
  const data=await res.json().catch(()=>({}));
  if(!res.ok){const e=new Error(data.error||'Connection failed. Please try again.');e.status=res.status;throw e;}
  return data;
}
function notify(message){$('store-toast').textContent=message;$('store-toast').classList.add('visible');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('store-toast').classList.remove('visible'),3500);}
function error(e){if(e.status===401){clearInterval(timer);$('dashboard').hidden=true;$('sign-in').hidden=false;}else{$('admin-error').textContent=e.message;$('admin-error').hidden=false;}}
function date(value){return new Date(value).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'});}
function updateSummary(s) {
  $('stat-unread').textContent=s.unread;$('stat-new').textContent=s.counts.New;
  $('stat-progress').textContent=s.counts.Confirmed+s.counts.Dispatched;$('stat-total').textContent=s.total;
  document.title=(s.unread?'('+s.unread+') ':'')+'Snackify · Owner dashboard';
  if(unreadBefore!==null && s.unread>unreadBefore){
    const message=(s.unread-unreadBefore)+' new Snackify order'+(s.unread-unreadBefore===1?'':'s')+' received!';
    notify(message);
    if('Notification' in window && Notification.permission==='granted') {try{new Notification('Snackify · New order',{body:message,tag:'snackify-order'});}catch{}}
  }
  unreadBefore=s.unread;
}
function renderOrders(data) {
  const rows=data.orders;
  $('orders-list').innerHTML=rows.length?rows.map(o=>`
    <article class="order-row" data-order="${esc(o._id)}">
      <div><span class="badge ${o.unread?'unread':''}">${o.unread?'Unread order':esc(o.status)}</span><h3>${esc(o.orderNumber)}</h3><p class="muted">${esc(date(o.createdAt))}</p></div>
      <div><h3>${esc(o.customer.name)}</h3><p><a href="tel:${esc(o.customer.phone.replace(/[^+\d]/g,''))}">${esc(o.customer.phone)}</a></p><p>${esc(o.customer.address)}</p>${o.customer.note?`<p class="muted">Note: ${esc(o.customer.note)}</p>`:''}</div>
      <div><ul class="order-products">${o.items.map(i=>`<li><span>${esc(i.name)} × ${i.quantity}</span><strong>${orderMoney(o,i.lineTotalPaise,i.lineTotalBaisa)}</strong></li>`).join('')}</ul><p class="order-total">Subtotal: ${orderMoney(o,o.totalPaise,o.totalBaisa)}</p><p class="muted">Payment &amp; delivery to confirm</p></div>
      <div><label>Status<select aria-label="Status for ${esc(o.orderNumber)}" data-status>${statuses.map(s=>`<option ${s===o.status?'selected':''}>${s}</option>`).join('')}</select></label><button class="button primary" type="button" data-save>Save status</button> ${o.unread?'<button class="button" type="button" data-read>Mark read</button>':''}</div>
    </article>`).join(''):'<p class="loading">No matching orders yet.</p>';
  const last=Math.max(1,Math.ceil(data.total/data.pageSize));
  $('page-label').textContent=`Page ${data.page} of ${last} · ${data.total} orders`;
  $('previous').disabled=data.page<=1;$('next').disabled=data.page>=last;
}
async function refresh(manual=false) {
  if(loading || updating || $('dashboard').hidden)return;
  loading=true;
  try{
    const summary=await request('/api/admin/snackify/summary');updateSummary(summary);
    // Don't overwrite a status selection the owner is editing. Manual refresh is also safe.
    if(activeTab==='orders' && !document.querySelector('[data-status][data-dirty="1"]')){
      const data=await request('/api/admin/snackify/orders?status='+encodeURIComponent($('filter').value)+'&page='+page);
      if(data.orders.length===0 && page>1){page=1;renderOrders(await request('/api/admin/snackify/orders?status='+encodeURIComponent($('filter').value)+'&page=1'));}
      else renderOrders(data);
    }
    $('admin-error').hidden=true;if(manual) notify('Orders refreshed.');
  }catch(e){error(e);}finally{loading=false;}
}
function switchTab(tab){activeTab=tab;$('orders-panel').hidden=tab!=='orders';$('products-panel').hidden=tab!=='products';$('orders-tab').setAttribute('aria-selected',tab==='orders');$('products-tab').setAttribute('aria-selected',tab==='products');if(tab==='products')loadProducts();else refresh();}
async function loadProducts(){
  try{
    const catalog=await request('/api/admin/snackify/products');products=catalog.products;
    $('product-edit-grid').innerHTML=products.map(p=>`
      <article class="product-edit"><div class="product-image" data-image="${p.image}"></div><div class="form-card"><h3>${esc(p.name)}</h3><label>Price (₹)<input type="number" name="price-${esc(p.id)}" min=".01" max="100000" step=".01" required value="${(p.pricePaise/100).toFixed(2)}"></label><label>Description<textarea name="description-${esc(p.id)}" maxlength="180" rows="2">${esc(p.description)}</textarea></label><label class="consent"><input type="checkbox" name="active-${esc(p.id)}" ${p.active?'checked':''}> Available for ordering</label></div></article>`).join('');
  }catch(e){error(e);}
}
$('orders-list').addEventListener('change',e=>{if(e.target.matches('[data-status]'))e.target.dataset.dirty='1';});
$('orders-list').addEventListener('click',async e=>{
  const button=e.target.closest('[data-save],[data-read]');if(!button||updating)return;
  const row=button.closest('[data-order]');const body=button.matches('[data-save]')?{status:row.querySelector('[data-status]').value}:{read:true};
  updating=true;button.disabled=true;
  try{await request('/api/admin/snackify/orders/'+encodeURIComponent(row.dataset.order),{method:'PATCH',body:JSON.stringify(body)});row.querySelector('[data-status]').removeAttribute('data-dirty');notify('Order updated.');}
  catch(e){error(e);}finally{updating=false;button.disabled=false;refresh();}
});
$('filter').onchange=()=>{page=1;document.querySelectorAll('[data-dirty]').forEach(x=>x.removeAttribute('data-dirty'));refresh();};
$('previous').onclick=()=>{page--;document.querySelectorAll('[data-dirty]').forEach(x=>x.removeAttribute('data-dirty'));refresh();};
$('next').onclick=()=>{page++;document.querySelectorAll('[data-dirty]').forEach(x=>x.removeAttribute('data-dirty'));refresh();};
$('orders-tab').onclick=()=>switchTab('orders');$('products-tab').onclick=()=>switchTab('products');$('refresh').onclick=()=>refresh(true);
$('copy-link').onclick=async()=>{const link=location.origin+'/snackify';try{await navigator.clipboard.writeText(link);notify('Customer link copied.');}catch{prompt('Copy this customer ordering link:',link);}};
$('product-form').addEventListener('submit',async e=>{
  e.preventDefault();if(updating || !products.length)return;
  const data=new FormData(e.target);
  const body={currency:'INR',products:products.map(p=>({id:p.id,pricePaise:Math.round(Number(data.get('price-'+p.id))*100),description:data.get('description-'+p.id),active:data.has('active-'+p.id)}))};
  updating=true;$('save-products').disabled=true;
  try{await request('/api/admin/snackify/products',{method:'POST',body:JSON.stringify(body)});notify('Product changes saved.');await loadProducts();}
  catch(e){error(e);}finally{updating=false;$('save-products').disabled=false;}
});
$('enable-notifications').onclick=async()=>{
  if(!('Notification' in window)){$('notification-status').textContent='Browser notifications are not supported. Keep this dashboard open for new-order updates.';return;}
  try{const permission=await Notification.requestPermission();$('notification-status').textContent=permission==='granted'?'Browser alerts enabled while this dashboard is open.':'Browser alerts not enabled. The dashboard will still update automatically.';}
  catch{$('notification-status').textContent='Browser alerts unavailable. Dashboard updates are still active.';}
};
(async()=>{
  try{const session=await request('/api/admin/me');$('admin-loading').hidden=true;if(!session.signedIn){$('sign-in').hidden=false;return;}$('dashboard').hidden=false;await refresh();timer=setInterval(refresh,15000);}
  catch(e){$('admin-loading').textContent=e.message;}
})();
