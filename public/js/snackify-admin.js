'use strict';
const $=id=>document.getElementById(id);
const team=document.body.dataset.portal==='team';
const api=team?'/api/snackify-team':'/api/admin/snackify';
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const inr=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:0,maximumFractionDigits:2});
const money=paise=>inr.format(paise/100);
const orderMoney=(order,paise,baisa)=>order.currency==='INR'?money(paise):'OMR '+(baisa/1000).toFixed(3);
const statuses=['New','Confirmed','Dispatched','Completed','Cancelled'];
const payments=['Unpaid','Paid','Refunded'];
let page=1,activeTab='orders',loading=false,updating=false,unreadBefore=null,timer,toastTimer,products=[],revision=null,actor=null,credentials='';
const managementTitle=team?'Snackify · Team portal':'Snackify · Owner dashboard';

async function request(url,options={}) {
  const res=await fetch(url,{cache:'no-store',...options,headers:{Accept:'application/json',...(options.body?{'Content-Type':'application/json'}:{})}});
  const data=await res.json().catch(()=>({}));
  if(!res.ok){const e=new Error(data.error||'Connection failed. Please try again.');e.status=res.status;e.mustChangePassword=data.mustChangePassword;throw e;}
  return data;
}
const call=(path,method='GET',body)=>request(api+path,{method,...(body===undefined?{}:{body:JSON.stringify(body)})});
function notify(message){$('store-toast').textContent=message;$('store-toast').classList.add('visible');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('store-toast').classList.remove('visible'),3500);}
async function copy(text,label){try{await navigator.clipboard.writeText(text);notify(label);}catch{prompt('Copy this text:',text);}}
function clearSensitive(){
  $('orders-list').textContent='';$('product-edit-grid').textContent='';products=[];revision=null;unreadBefore=null;
  if($('staff-list'))$('staff-list').textContent='';
  if($('new-credentials'))dismissCredentials();
}
function showLogin(){
  clearInterval(timer);clearSensitive();actor=null;$('dashboard').hidden=true;$('admin-loading').hidden=true;$('sign-in').hidden=false;
  document.title=managementTitle;
  if(team){$('password-panel').hidden=true;$('staff-name').textContent='';$('logout').hidden=true;$('change-password').hidden=true;}
}
function showPassword(required){
  clearInterval(timer);clearSensitive();$('dashboard').hidden=true;$('sign-in').hidden=true;$('password-panel').hidden=false;
  $('password-title').textContent=required?'Set your own password':'Change password';
  $('password-message').textContent=required?'You signed in with a temporary password. Set a new password with at least 12 characters.':'Choose a new password with at least 12 characters.';
  $('password-form').reset();$('password-error').hidden=true;$('cancel-password').hidden=required;$('change-password').hidden=true;
}
function showDashboard(session){
  $('admin-loading').hidden=true;
  if(!session.signedIn){showLogin();return;}
  actor=team?session.staff:{canEditProducts:true,displayName:'Owner'};
  $('sign-in').hidden=true;
  if(team){
    $('logout').hidden=false;$('staff-name').textContent=actor.displayName;
    if(actor.mustChangePassword){showPassword(true);return;}
    $('change-password').hidden=false;$('password-panel').hidden=true;
  }
  $('dashboard').hidden=false;$('products-tab').hidden=!actor.canEditProducts;
  activeTab='orders';page=1;const initialTab=!team && new URLSearchParams(location.search).get('tab')==='staff'?'staff':'orders';switchTab(initialTab);clearInterval(timer);timer=setInterval(refresh,15000);
}
function error(e){
  if(e.status===401){showLogin();if(team){$('login-error').textContent='Your session ended. Please sign in again.';$('login-error').hidden=false;}}
  else if(e.mustChangePassword && team){showPassword(true);}
  else{$('admin-error').textContent=e.message;$('admin-error').hidden=false;}
}
function date(value){return new Date(value).toLocaleString(undefined,{dateStyle:'medium',timeStyle:'short'});}
function updateSummary(s) {
  $('stat-unread').textContent=s.unread;$('stat-new').textContent=s.counts.New;
  $('stat-progress').textContent=s.counts.Confirmed+s.counts.Dispatched;$('stat-total').textContent=s.total;
  document.title=(s.unread?'('+s.unread+') ':'')+managementTitle;
  if(unreadBefore!==null && s.unread>unreadBefore){
    const message=(s.unread-unreadBefore)+' new Snackify order'+(s.unread-unreadBefore===1?'':'s')+' received!';
    notify(message);
    if('Notification' in window && Notification.permission==='granted'){try{new Notification('Snackify · New order',{body:message,tag:'snackify-order'});}catch{}}
  }
  unreadBefore=s.unread;
}
function renderOrders(data) {
  const rows=data.orders;
  $('orders-list').innerHTML=rows.length?rows.map(o=>{
    const payment=payments.includes(o.paymentStatus)?o.paymentStatus:'Unpaid';
    return `<article class="order-row" data-order="${esc(o._id)}">
      <div><span class="badge ${o.unread?'unread':''}">${o.unread?'Unread order':esc(o.status)}</span><h3>${esc(o.orderNumber)}</h3><p class="muted">${esc(date(o.createdAt))}</p><span class="payment-label" data-payment="${payment}">Payment: ${payment}</span></div>
      <div><h3>${esc(o.customer.name)}</h3><p><a href="tel:${esc(o.customer.phone.replace(/[^+\d]/g,''))}">${esc(o.customer.phone)}</a></p><p>${esc(o.customer.address)}</p>${o.customer.note?`<p class="muted">Note: ${esc(o.customer.note)}</p>`:''}</div>
      <div><ul class="order-products">${o.items.map(i=>`<li><span>${esc(i.name)} × ${i.quantity}</span><strong>${orderMoney(o,i.lineTotalPaise,i.lineTotalBaisa)}</strong></li>`).join('')}</ul><p class="order-total">Subtotal: ${orderMoney(o,o.totalPaise,o.totalBaisa)}</p><p class="muted">Delivery fee to confirm</p>${o.paymentUpdatedAt?`<p class="muted">Payment updated ${esc(date(o.paymentUpdatedAt))}</p>`:''}</div>
      <div><label>Order status<select aria-label="Order status for ${esc(o.orderNumber)}" data-status data-initial="${esc(o.status)}">${statuses.map(s=>`<option ${s===o.status?'selected':''}>${s}</option>`).join('')}</select></label><label>Payment status<select aria-label="Payment status for ${esc(o.orderNumber)}" data-payment-status data-initial="${payment}">${payments.map(s=>`<option ${s===payment?'selected':''}>${s}</option>`).join('')}</select></label><button class="button primary" type="button" data-save>Save changes</button> ${o.unread?'<button class="button" type="button" data-read>Mark read</button>':''}</div>
    </article>`;}).join(''):'<p class="loading">No matching orders yet.</p>';
  const last=Math.max(1,Math.ceil(data.total/data.pageSize));
  $('page-label').textContent=`Page ${data.page} of ${last} · ${data.total} orders`;
  $('previous').disabled=data.page<=1;$('next').disabled=data.page>=last;
}
async function refresh(manual=false) {
  if(loading || updating || $('dashboard').hidden)return;
  loading=true;
  try{
    if(team){
      const session=await call('/me');
      if(!session.signedIn){showLogin();return;}
      actor=session.staff;
      if(actor.mustChangePassword){showPassword(true);return;}
      $('products-tab').hidden=!actor.canEditProducts;
      if(activeTab==='products'&&!actor.canEditProducts){products=[];$('product-edit-grid').textContent='';switchTab('orders');}
    }
    const summary=await call('/summary');if($('dashboard').hidden)return;updateSummary(summary);
    if(activeTab==='orders' && !document.querySelector('[data-dirty="1"]')){
      const query='/orders?status='+encodeURIComponent($('filter').value)+'&payment='+encodeURIComponent($('payment-filter').value)+'&page=';
      const data=await call(query+page);
      if($('dashboard').hidden||activeTab!=='orders')return;
      if(data.orders.length===0 && page>1){page=1;renderOrders(await call(query+'1'));}
      else renderOrders(data);
    }
    if(manual)notify('Orders refreshed.');
  }catch(e){error(e);}finally{loading=false;}
}
function switchTab(tab){
  if(tab==='products'&&!actor?.canEditProducts)return;
  if(tab==='staff'&&team)return;
  activeTab=tab;
  for(const name of ['orders','products','staff']){
    if($(name+'-panel'))$(name+'-panel').hidden=tab!==name;
    if($(name+'-tab'))$(name+'-tab').setAttribute('aria-selected',String(tab===name));
  }
  $('admin-error').hidden=true;
  if(tab!=='staff'&&$('new-credentials'))dismissCredentials();
  if(tab==='products')loadProducts();else if(tab==='staff')loadStaff();else refresh();
}
function photoMarkup(p){
  if(p.hasPhoto && p.id)return `<div class="product-image custom-photo"><img alt="${esc(p.name)}" src="/api/snackify/photo/${encodeURIComponent(p.id)}?v=${Number(p.photoVersion)||0}"></div>`;
  if([0,1,2].includes(p.image))return `<div class="product-image" data-image="${p.image}"></div>`;
  return `<div class="product-image product-placeholder">${esc(p.name||'New product')}</div>`;
}
function renderProducts(){
  $('product-edit-grid').innerHTML=products.map((p,i)=>`
    <article class="product-edit" data-product-index="${i}"><div data-product-photo>${photoMarkup(p)}</div><div class="form-card">
    <h3>${esc(p.name||'New product')}</h3>
    <label>Product name<input name="name-${i}" required maxlength="80" value="${esc(p.name)}"></label>
    <label>Category<input name="category-${i}" required maxlength="50" value="${esc(p.category||'Other')}"></label>
    <label>Price (₹)<input type="number" name="price-${i}" min=".01" max="100000" step=".01" required value="${p.pricePaise>0?(p.pricePaise/100).toFixed(2):''}"></label>
    <label>Description<textarea name="description-${i}" maxlength="180" rows="2">${esc(p.description)}</textarea></label>
    <label class="consent"><input type="checkbox" name="active-${i}" ${p.active?'checked':''}> Available for ordering</label>
    ${p.id?`<div class="photo-picker"><label>Product photo<input type="file" accept="image/jpeg,image/png,image/webp" data-photo-file></label><button class="button" type="button" data-upload>Upload photo</button></div>`:'<button class="button" type="button" data-remove-draft>Remove draft</button><p class="muted">Save to add a product photo.</p>'}
    </div></article>`).join('');
  $('add-product').disabled=products.length>=50;
}
function collectProducts(){
  const data=new FormData($('product-form'));
  return products.map((p,i)=>({...p,name:data.get('name-'+i),category:data.get('category-'+i),pricePaise:Math.round(Number(data.get('price-'+i))*100),description:data.get('description-'+i),active:data.has('active-'+i)}));
}
async function loadProducts(){
  $('product-edit-grid').textContent='Loading products…';$('save-products').disabled=true;$('add-product').disabled=true;
  try{const result=await call('/products');if(activeTab!=='products'||$('dashboard').hidden)return;products=result.products;revision=result.revision;renderProducts();$('save-products').disabled=false;}
  catch(e){error(e);}
}
async function compressPhoto(file){
  if(!file || file.size>12*1024*1024 || !['image/jpeg','image/png','image/webp'].includes(file.type))throw new Error('Choose a JPEG, PNG or WebP photo up to 12 MB.');
  const url=URL.createObjectURL(file),img=new Image();
  try{
    await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=()=>reject(new Error('Unable to open this photo.'));img.src=url;});
    const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
    let max=1000,encoded='';
    for(let attempt=0;attempt<6;attempt++){
      const scale=Math.min(1,max/Math.max(img.naturalWidth,img.naturalHeight));
      canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
      ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);
      encoded=canvas.toDataURL('image/jpeg',.78);
      if(encoded.length<=310000)return encoded;max=Math.round(max*.75);
    }
    throw new Error('Photo is too detailed. Choose a smaller image.');
  }finally{URL.revokeObjectURL(url);}
}
$('orders-list').addEventListener('change',e=>{if(e.target.matches('[data-status],[data-payment-status]')){if(e.target.value!==e.target.dataset.initial)e.target.dataset.dirty='1';else e.target.removeAttribute('data-dirty');}});
$('orders-list').addEventListener('click',async e=>{
  const button=e.target.closest('[data-save],[data-read]');if(!button||updating)return;
  const row=button.closest('[data-order]');const body={};
  if(button.matches('[data-read]'))body.read=true;
  else{const status=row.querySelector('[data-status]'),payment=row.querySelector('[data-payment-status]');if(status.dataset.dirty==='1')body.status=status.value;if(payment.dataset.dirty==='1')body.paymentStatus=payment.value;}
  if(!Object.keys(body).length){notify('No changes to save.');return;}
  updating=true;button.disabled=true;
  try{await call('/orders/'+encodeURIComponent(row.dataset.order),'PATCH',body);row.querySelectorAll('[data-dirty]').forEach(el=>el.removeAttribute('data-dirty'));$('admin-error').hidden=true;notify('Order updated.');}
  catch(e){error(e);}finally{updating=false;button.disabled=false;refresh();}
});
function discardEdits(){document.querySelectorAll('#orders-list [data-dirty]').forEach(x=>x.removeAttribute('data-dirty'));}
$('filter').onchange=$('payment-filter').onchange=()=>{page=1;discardEdits();refresh();};
$('previous').onclick=()=>{page--;discardEdits();refresh();};
$('next').onclick=()=>{page++;discardEdits();refresh();};
$('orders-tab').onclick=()=>switchTab('orders');$('products-tab').onclick=()=>switchTab('products');$('refresh').onclick=()=>refresh(true);
$('copy-link').onclick=()=>copy(location.origin+'/snackify','Customer link copied.');
$('add-product').onclick=()=>{
  if(updating||products.length>=50)return;
  products=collectProducts();products.push({id:null,name:'',category:'Other',description:'',pricePaise:0,active:true,image:null});renderProducts();
  const input=$('product-edit-grid').lastElementChild?.querySelector('input');input?.focus();input?.scrollIntoView({block:'center',behavior:'smooth'});
};
$('product-edit-grid').addEventListener('click',async e=>{
  const button=e.target.closest('[data-upload],[data-remove-draft]');if(!button||updating)return;
  const row=button.closest('[data-product-index]'),i=Number(row.dataset.productIndex);
  if(button.matches('[data-remove-draft]')){products=collectProducts();products.splice(i,1);renderProducts();return;}
  const product=products[i];if(!product?.id)return;updating=true;button.disabled=true;
  try{
    const photo=await compressPhoto(row.querySelector('[data-photo-file]').files[0]);
    await call('/products/'+encodeURIComponent(product.id)+'/photo','POST',{photo});
    product.hasPhoto=true;product.photoVersion=Date.now();row.querySelector('[data-product-photo]').innerHTML=photoMarkup(product);
    $('admin-error').hidden=true;notify('Product photo updated.');
  }catch(e){error(e);}finally{updating=false;button.disabled=false;}
});
$('product-form').addEventListener('submit',async e=>{
  e.preventDefault();if(updating||!products.length)return;const edited=collectProducts();
  const body={currency:'INR',revision,products:edited.map(p=>({id:p.id,name:p.name,category:p.category,pricePaise:p.pricePaise,description:p.description,active:p.active}))};
  updating=true;$('save-products').disabled=true;
  try{const result=await call('/products','POST',body);if($('dashboard').hidden)return;products=result.products;revision=result.revision;renderProducts();$('admin-error').hidden=true;notify('Product changes saved.');}
  catch(e){error(e);}finally{updating=false;$('save-products').disabled=false;}
});
$('enable-notifications').onclick=async()=>{
  if(!('Notification' in window)){$('notification-status').textContent='Browser notifications are not supported. Keep this dashboard open for new-order updates.';return;}
  try{const permission=await Notification.requestPermission();$('notification-status').textContent=permission==='granted'?'Browser alerts enabled while this dashboard is open.':'Browser alerts not enabled. The dashboard will still update automatically.';}
  catch{$('notification-status').textContent='Browser alerts unavailable. Dashboard updates are still active.';}
};
function dismissCredentials(){credentials='';$('credential-text').textContent='';$('new-credentials').hidden=true;}
function showCredentials(result){
  credentials='Snackify team portal: '+location.origin+'/snackify-team\nUsername: '+result.staff.username+'\nTemporary password: '+result.temporaryPassword;
  $('credential-text').textContent=credentials;$('new-credentials').hidden=false;$('new-credentials').scrollIntoView({behavior:'smooth',block:'center'});
}
async function loadStaff(){
  try{const data=await call('/staff');if(activeTab!=='staff'||$('dashboard').hidden)return;
    $('staff-list').innerHTML=data.staff.length?data.staff.map(p=>`<article class="staff-row" data-staff="${esc(p.username)}"><div><h3>${esc(p.displayName)}</h3><p class="muted">@${esc(p.username)}</p><span class="staff-status">${p.enabled?(p.mustChangePassword?'Active · password change required':'Active'):'Disabled'}</span></div><label class="consent"><input type="checkbox" data-product-permission ${p.canEditProducts?'checked':''}> Product editing</label><div class="admin-actions"><button type="button" class="button" data-enabled="${!p.enabled}">${p.enabled?'Disable':'Enable'}</button><button type="button" class="button" data-reset>Reset password</button></div></article>`).join(''):'<p class="loading">No staff accounts yet. Create one above.</p>';
  }catch(e){error(e);}
}
if(!team){
  $('staff-tab').onclick=()=>switchTab('staff');
  $('copy-team-link').onclick=()=>copy(location.origin+'/snackify-team','Team login link copied.');
  $('copy-credentials').onclick=()=>copy(credentials,'Login details copied.');
  $('dismiss-credentials').onclick=dismissCredentials;
  $('staff-form').addEventListener('submit',async e=>{
    e.preventDefault();if(updating)return;const values=new FormData(e.target);updating=true;$('create-staff').disabled=true;
    try{const result=await call('/staff','POST',{displayName:values.get('displayName'),username:values.get('username'),canEditProducts:values.has('canEditProducts')});e.target.reset();showCredentials(result);await loadStaff();$('admin-error').hidden=true;notify('Staff account created.');}
    catch(e){error(e);}finally{updating=false;$('create-staff').disabled=false;}
  });
  $('staff-list').addEventListener('change',async e=>{
    const checkbox=e.target.closest('[data-product-permission]');if(!checkbox||updating)return;updating=true;checkbox.disabled=true;
    try{await call('/staff/'+encodeURIComponent(checkbox.closest('[data-staff]').dataset.staff),'PATCH',{canEditProducts:checkbox.checked});notify('Permission updated.');}
    catch(e){checkbox.checked=!checkbox.checked;error(e);}finally{updating=false;checkbox.disabled=false;}
  });
  $('staff-list').addEventListener('click',async e=>{
    const b=e.target.closest('[data-enabled],[data-reset]');if(!b||updating)return;
    const user=b.closest('[data-staff]').dataset.staff,reset=b.matches('[data-reset]');
    if(!confirm(reset?'Reset password and sign this staff member out?':b.dataset.enabled==='true'?'Enable this staff account?':'Disable this staff account and sign them out?'))return;
    updating=true;b.disabled=true;
    try{const result=await call('/staff/'+encodeURIComponent(user)+(reset?'/reset':''),reset?'POST':'PATCH',reset?{}:{enabled:b.dataset.enabled==='true'});
      if(reset)showCredentials(result);await loadStaff();notify(reset?'Password reset.':'Staff access updated.');
    }catch(e){error(e);}finally{updating=false;b.disabled=false;}
  });
}else{
  $('team-login-form').addEventListener('submit',async e=>{
    e.preventDefault();const data=Object.fromEntries(new FormData(e.target));$('team-login-button').disabled=true;$('login-error').hidden=true;
    try{const result=await call('/login','POST',data);e.target.reset();showDashboard(result);}
    catch(e){$('login-error').textContent=e.message;$('login-error').hidden=false;}
    finally{$('team-login-button').disabled=false;}
  });
  $('logout').onclick=async()=>{if(updating)return;try{await call('/logout','POST',{});showLogin();notify('Signed out.');}catch(e){notify(e.message);}};
  $('change-password').onclick=()=>showPassword(false);
  $('cancel-password').onclick=()=>showDashboard({signedIn:true,staff:actor});
  $('password-form').addEventListener('submit',async e=>{
    e.preventDefault();const data=Object.fromEntries(new FormData(e.target));$('password-error').hidden=true;
    if(data.newPassword!==data.confirmPassword){$('password-error').textContent='Passwords do not match.';$('password-error').hidden=false;return;}
    $('save-password').disabled=true;
    try{const result=await call('/password','POST',{currentPassword:data.currentPassword,newPassword:data.newPassword});e.target.reset();showDashboard(result);notify('Password changed.');}
    catch(e){if(e.status===401)error(e);else{$('password-error').textContent=e.message;$('password-error').hidden=false;}}
    finally{$('save-password').disabled=false;}
  });
}
(async()=>{
  try{const session=team?await call('/me'):await request('/api/admin/me');showDashboard(session);}
  catch(e){$('admin-loading').textContent=e.message;}
})();
