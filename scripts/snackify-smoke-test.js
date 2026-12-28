'use strict';
// Local integration test; no database or production data is used. Run with node scripts/snackify-smoke-test.js.
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const tables = new Map();
const replicate = value => value == null ? value : structuredClone(value);
const matches = (doc,filter) => Object.entries(filter).every(([key,value])=>value?.$in ? value.$in.some(v=>v===null ? doc[key]==null : doc[key]===v) : value===null ? doc[key]==null : doc[key]===value);
const collection = async name => {
  if (!tables.has(name)) tables.set(name,new Map());
  const table=tables.get(name);
  return {
    async findOne(filter){return replicate([...table.values()].find(doc=>matches(doc,filter))||null);},
    async insertOne(doc){if(table.has(doc._id)){const e=new Error('duplicate');e.code=11000;throw e;}table.set(doc._id,replicate(doc));},
    async updateOne(filter,changes,options={}){let doc=[...table.values()].find(d=>matches(d,filter));const existing=!!doc;if(!doc&&options.upsert){doc={...filter};table.set(doc._id,doc);}if(doc)Object.assign(doc,replicate(changes.$set||{}));return{matchedCount:Number(existing)};},
    async findOneAndUpdate(filter,changes){let doc=table.get(filter._id);if(!doc){doc={...filter,...changes.$setOnInsert};table.set(doc._id,doc);}for(const [k,v] of Object.entries(changes.$inc||{}))doc[k]=(doc[k]||0)+v;return replicate(doc);},
    find(filter,options={}){let rows=[...table.values()].filter(doc=>matches(doc,filter)).map(replicate);if(options.projection?.fingerprint===0)rows.forEach(doc=>delete doc.fingerprint);
      return {sort(){rows.sort((a,b)=>b.createdAt-a.createdAt);return this;},skip(n){rows=rows.slice(n);return this;},limit(n){rows=rows.slice(0,n);return this;},async toArray(){return rows;}};},
    async countDocuments(filter){return [...table.values()].filter(doc=>matches(doc,filter)).length;},
    aggregate(){const data=new Map();for(const order of table.values()){const row=data.get(order.status)||{_id:order.status,count:0,unread:0};row.count++;row.unread+=Number(order.unread);data.set(order.status,row);}return{async toArray(){return [...data.values()]}};}
  };
};
// Inject only the database layer, preserving the real router and cookie signing logic.
const dbPath=require.resolve('../server/db');
require.cache[dbPath]={id:dbPath,filename:dbPath,loaded:true,exports:{collection,config:{sessionSecret:'local-test-only-secret',whatsapp:''}}};
const sessions=require('../server/sessions');
const {handle}=require('../server/router');
const cookieFor=role=>{let cookie;sessions.signIn({headers:{}},{setHeader(_name,value){cookie=value.split(';')[0];}},role,role,'Test');return cookie;};
const ownerCookie=cookieFor(sessions.OWNER),customerCookie=cookieFor(sessions.CUSTOMER);
const root=path.resolve(__dirname,'../public');
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.jpg':'image/jpeg'};
const server=http.createServer((req,res)=>{
  if(req.url.startsWith('/api/'))return handle(req,res);
  const pathname=new URL(req.url,'http://localhost').pathname;
  const relative=({'/snackify':'snackify.html','/snackify-admin':'snackify-admin.html','/snackify-team':'snackify-team.html','/admin':'admin.html'})[pathname]||pathname.replace(/^\/+/, '');
  const file=path.resolve(root,relative);
  if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.statusCode=404;return res.end('Not found');}
  res.setHeader('content-type',types[path.extname(file)]||'application/octet-stream');fs.createReadStream(file).pipe(res);
});
async function main(){
  await new Promise(resolve=>server.listen(process.env.PREVIEW_PORT?Number(process.env.PREVIEW_PORT):0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  if(process.env.PREVIEW_PORT){console.log(JSON.stringify({origin,ownerCookie}));return;}
  const request=async(url,method='GET',body,cookie,headers={})=>{const res=await fetch(origin+url,{method,headers:{...(cookie?{cookie}:{}),...(body?{'content-type':'application/json'}:{}),...headers},body:body?JSON.stringify(body):undefined});return [res.status,await res.json(),res.headers.get('set-cookie')?.split(';')[0],res.headers.get('set-cookie')];};
  const [catalogStatus,catalog]=await request('/api/snackify/products');assert.equal(catalogStatus,200);assert.equal(catalog.products.length,3);assert.equal(catalog.currency,'INR');
  assert.equal(catalog.products[0].pricePaise,25000);
  assert.equal((await request('/api/admin/snackify/orders'))[0],401);
  assert.equal((await request('/api/admin/snackify/orders','GET',undefined,customerCookie))[0],401);
  const order={currency:'INR',requestId:crypto.randomUUID(),name:'Test Customer',phone:'+91 9000000000',address:'Test delivery address',note:'Test only',items:[{id:'face-pack',quantity:2,pricePaise:25000},{id:'protein-powder',quantity:1,pricePaise:55000}]};
  assert.equal((await request('/api/snackify/orders','POST',{...order,currency:'OMR'}))[0],409);
  const tampered=replicate(order);tampered.requestId=crypto.randomUUID();tampered.items[0].pricePaise=1;
  assert.equal((await request('/api/snackify/orders','POST',tampered))[0],409);
  const [created,result]=await request('/api/snackify/orders','POST',order);assert.equal(created,201);assert.equal(result.totalPaise,105000);assert.equal(result.currency,'INR');assert.match(result.orderNumber,/^SNK-/);
  const [repeated,repeat]=await request('/api/snackify/orders','POST',order);assert.equal(repeated,201);assert.equal(repeat.orderNumber,result.orderNumber);
  const changed=replicate(order);changed.name='Different Customer';assert.equal((await request('/api/snackify/orders','POST',changed))[0],409);
  const [listStatus,list]=await request('/api/admin/snackify/orders','GET',undefined,ownerCookie);assert.equal(listStatus,200);assert.equal(list.total,1);assert.equal(list.orders[0].customer.name,'Test Customer');assert.equal(list.orders[0].fingerprint,undefined);
  let [,summary]=await request('/api/admin/snackify/summary','GET',undefined,ownerCookie);assert.equal(summary.unread,1);assert.equal(summary.counts.New,1);
  assert.equal((await request('/api/admin/snackify/orders/'+order.requestId,'PATCH',{status:'Confirmed'},customerCookie))[0],401);
  assert.equal((await request('/api/admin/snackify/orders/'+order.requestId,'PATCH',{status:'Confirmed'},ownerCookie))[0],200);
  [,summary]=await request('/api/admin/snackify/summary','GET',undefined,ownerCookie);assert.equal(summary.unread,0);assert.equal(summary.counts.Confirmed,1);
  // Historical OMR data must remain unchanged when the catalog switches to INR.
  const legacyId=crypto.randomUUID();
  await (await collection('snackify_orders')).insertOne({_id:legacyId,orderNumber:'SNK-LEGACY',currency:'OMR',totalBaisa:2500,items:[{id:'face-pack',name:'Face Pack',quantity:1,priceBaisa:2500,lineTotalBaisa:2500}],customer:{name:'Legacy order',phone:'90000000',address:'Test'},status:'Completed',unread:false,createdAt:new Date(),updatedAt:new Date()});
  const [,legacyList]=await request('/api/admin/snackify/orders','GET',undefined,ownerCookie);
  assert.equal(legacyList.orders.find(o=>o._id===legacyId).totalBaisa,2500);
  assert.equal(legacyList.orders.find(o=>o._id===legacyId).currency,'OMR');
  await (await collection('snackify_settings')).updateOne({_id:'catalog'},{$set:{products:[{id:'face-pack',priceBaisa:9999,description:'Saved description',active:true},{id:'menthe-leha',priceBaisa:3500,active:false}]}},{upsert:true});
  const [,legacyCatalog]=await request('/api/admin/snackify/products','GET',undefined,ownerCookie);
  assert.equal(legacyCatalog.products[0].pricePaise,25000);
  assert.equal(legacyCatalog.products[0].description,'Saved description');
  assert.equal(legacyCatalog.products[1].active,false);
  const [prodStatus,prod]=await request('/api/admin/snackify/products','GET',undefined,ownerCookie);assert.equal(prodStatus,200);
  prod.products[0].pricePaise=29000;prod.products[1].active=false;
  assert.equal((await request('/api/admin/snackify/products','POST',prod,ownerCookie))[0],200);
  const [,changedCatalog]=await request('/api/snackify/products');assert.equal(changedCatalog.products.length,2);assert.equal(changedCatalog.products[0].pricePaise,29000);
  assert.equal((await request('/api/snackify/orders','POST',{...order,requestId:crypto.randomUUID()}))[0],409);
  // Staff access is entirely separate from CrickSha owner/customer access.
  const team='/api/snackify-team', owner='/api/admin/snackify';
  assert.equal((await request(team+'/orders'))[0],401);
  assert.equal((await request(team+'/orders','GET',undefined,ownerCookie))[0],401);
  assert.equal((await request(owner+'/staff','POST',{displayName:'Test Worker',username:'test.worker',canEditProducts:true},customerCookie))[0],401);
  assert.equal((await request(owner+'/staff','POST',{displayName:'Test Worker',username:'test.worker',canEditProducts:false},ownerCookie,{'sec-fetch-site':'cross-site'}))[0],403);
  const [staffCreated,worker]=await request(owner+'/staff','POST',{displayName:'Test Worker',username:'test.worker',canEditProducts:false},ownerCookie);
  assert.equal(staffCreated,201);assert.equal(worker.staff.mustChangePassword,true);assert.ok(worker.temporaryPassword.length>=12);
  const stored=await (await collection('snackify_staff')).findOne({_id:'test.worker'});
  assert.ok(stored.passwordHash);assert.notEqual(stored.passwordHash,worker.temporaryPassword);assert.ok(!JSON.stringify(stored).includes(worker.temporaryPassword));
  assert.equal((await request(owner+'/staff','POST',{displayName:'Another',username:'test.worker',canEditProducts:true},ownerCookie))[0],409);
  const [,staffList]=await request(owner+'/staff','GET',undefined,ownerCookie);assert.equal(staffList.staff.length,1);assert.equal(staffList.staff[0].passwordHash,undefined);
  assert.equal((await request(team+'/login','POST',{username:'test.worker',password:'incorrect'}))[0],401);
  const [loginStatus,login,initialCookie,cookieHeader]=await request(team+'/login','POST',{username:'test.worker',password:worker.temporaryPassword},undefined,{'x-forwarded-proto':'https'});
  assert.equal(loginStatus,200);assert.equal(login.staff.mustChangePassword,true);assert.match(cookieHeader,/HttpOnly/);assert.match(cookieHeader,/SameSite=Strict/);assert.match(cookieHeader,/Secure/);assert.match(cookieHeader,/Path=\/api\/snackify-team/);
  assert.equal((await request(team+'/orders','GET',undefined,initialCookie))[0],403);
  assert.equal((await request(team+'/password','POST',{currentPassword:worker.temporaryPassword,newPassword:'short'},initialCookie))[0],400);
  const newPassword='test-long-password-only';
  const [passwordStatus,,staffCookie]=await request(team+'/password','POST',{currentPassword:worker.temporaryPassword,newPassword},initialCookie);
  assert.equal(passwordStatus,200);assert.notEqual(staffCookie,initialCookie);
  assert.equal((await request(team+'/orders','GET',undefined,initialCookie))[0],401);
  assert.equal((await request(team+'/orders','GET',undefined,staffCookie))[0],200);
  assert.equal((await request(team+'/products','GET',undefined,staffCookie))[0],403);
  assert.equal((await request('/api/admin/accounts','GET',undefined,staffCookie))[0],401);
  assert.equal((await request('/api/admin/report','GET',undefined,staffCookie))[0],401);
  assert.equal((await request(owner+'/staff','GET',undefined,staffCookie))[0],401);
  assert.equal((await request(team+'/staff','GET',undefined,staffCookie))[0],404);
  assert.equal((await request('/api/auctions','POST',{},staffCookie))[0],401);
  assert.equal((await request('/api/account/me','GET',undefined,staffCookie))[1].signedIn,false);
  assert.equal((await request(team+'/orders/'+order.requestId,'PATCH',{paymentStatus:'Paid'},staffCookie))[0],200);
  const [,paid]=await request(team+'/orders','GET',undefined,staffCookie);
  const paidOrder=paid.orders.find(o=>o._id===order.requestId);
  assert.equal((await request(team+'/orders?payment=Paid','GET',undefined,staffCookie))[1].total,1);
  assert.equal((await request(team+'/orders?payment=Unpaid','GET',undefined,staffCookie))[1].orders.find(o=>o._id===legacyId).paymentStatus,'Unpaid');
  assert.equal(paidOrder.status,'Confirmed');assert.equal(paidOrder.paymentStatus,'Paid');assert.equal(paidOrder.paymentUpdatedBy,'staff:test.worker');
  assert.equal((await request(team+'/orders/'+order.requestId,'PATCH',{paymentStatus:'made-up'},staffCookie))[0],400);
  assert.equal((await request(team+'/orders/'+order.requestId,'PATCH',{status:'Completed'},staffCookie))[0],200);
  assert.equal((await request(team+'/orders','GET',undefined,staffCookie))[1].orders.find(o=>o._id===order.requestId).paymentStatus,'Paid');
  // Owner permission changes apply immediately, and newly added products reach the public store.
  assert.equal((await request(owner+'/staff/test.worker','PATCH',{canEditProducts:true},ownerCookie))[0],200);
  const [,staffCatalog]=await request(team+'/products','GET',undefined,staffCookie);
  staffCatalog.products.push({id:null,name:'New Wellness Product',category:'Wellness',description:'Test product',pricePaise:12300,active:true});
  const [newCatalogStatus,newCatalog]=await request(team+'/products','POST',staffCatalog,staffCookie);
  assert.equal(newCatalogStatus,200);const newProduct=newCatalog.products.find(p=>p.name==='New Wellness Product');assert.ok(newProduct.id);
  assert.equal((await request(team+'/products','POST',staffCatalog,staffCookie))[0],409);
  assert.equal((await request('/api/snackify/products'))[1].products.find(p=>p.id===newProduct.id).pricePaise,12300);
  const photoBase64='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+Xn6cAAAAASUVORK5CYII=';
  assert.equal((await request(team+'/products/'+newProduct.id+'/photo','POST',{photo:'data:image/png;base64,'+photoBase64},staffCookie))[0],200);
  assert.equal((await request(team+'/products/'+newProduct.id+'/photo','POST',{photo:'data:image/svg+xml;base64,AAAA'},staffCookie))[0],400);
  const photo=await fetch(origin+'/api/snackify/photo/'+newProduct.id);assert.equal(photo.status,200);assert.equal(photo.headers.get('content-type'),'image/png');assert.equal(Buffer.from(await photo.arrayBuffer()).toString('base64'),photoBase64);
  assert.equal((await request('/api/snackify/products'))[1].products.find(p=>p.id===newProduct.id).hasPhoto,true);
  const newOrder={...order,requestId:crypto.randomUUID(),items:[{id:newProduct.id,quantity:2,pricePaise:12300}]};
  assert.equal((await request('/api/snackify/orders','POST',newOrder))[1].totalPaise,24600);
  const [,editCatalog]=await request(team+'/products','GET',undefined,staffCookie);
  editCatalog.products.find(p=>p.id===newProduct.id).pricePaise=50000;
  editCatalog.products.find(p=>p.id===newProduct.id).active=false;
  assert.equal((await request(team+'/products','POST',editCatalog,staffCookie))[0],200);
  assert.ok(!(await request('/api/snackify/products'))[1].products.some(p=>p.id===newProduct.id));
  assert.equal((await request(team+'/orders','GET',undefined,staffCookie))[1].orders.find(o=>o._id===newOrder.requestId).totalPaise,24600);
  assert.equal((await request(owner+'/staff/test.worker','PATCH',{enabled:false},ownerCookie))[0],200);
  assert.equal((await request(team+'/orders','GET',undefined,staffCookie))[0],401);
  assert.equal((await request(team+'/login','POST',{username:'test.worker',password:newPassword}))[0],401);
  assert.equal((await request(owner+'/staff/test.worker','PATCH',{enabled:true},ownerCookie))[0],200);
  const [reloginStatus,,reloginCookie]=await request(team+'/login','POST',{username:'test.worker',password:newPassword});assert.equal(reloginStatus,200);
  const [resetStatus,reset]=await request(owner+'/staff/test.worker/reset','POST',{},ownerCookie);assert.equal(resetStatus,200);assert.notEqual(reset.temporaryPassword,worker.temporaryPassword);
  assert.equal((await request(team+'/orders','GET',undefined,reloginCookie))[0],401);
  assert.equal((await request(team+'/login','POST',{username:'test.worker',password:newPassword}))[0],401);
  const [resetLogin,,resetCookie]=await request(team+'/login','POST',{username:'test.worker',password:reset.temporaryPassword});assert.equal(resetLogin,200);
  assert.equal((await request(team+'/logout','POST',{},resetCookie))[0],200);
  assert.equal((await request(team+'/me','GET',undefined,resetCookie))[1].signedIn,false);
  assert.equal((await request(owner+'/orders','GET',undefined,ownerCookie))[0],200);
  for(const page of ['/snackify','/snackify-admin','/snackify-team','/js/snackify.js','/css/snackify.css','/images/snackify/products.jpg'])assert.equal((await fetch(origin+page)).status,200);
  console.log('PASS: catalog, checkout, server-side pricing, duplicate protection, owner security, unread notifications, status updates, INR catalog editing, historical OMR orders, staff isolation, password rotation, account revocation, product permission enforcement, dynamic product checkout, photo upload, price snapshots, payment and delivery isolation, and assets.');
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{if(!process.env.PREVIEW_PORT)server.close();});
