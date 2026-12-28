'use strict';
const assert=require('node:assert/strict'),http=require('node:http'),crypto=require('node:crypto'),fs=require('node:fs'),vm=require('node:vm');
const tables=new Map();
const clone=v=>v==null?v:structuredClone(v);
const match=(doc,query)=>Object.entries(query).every(([k,v])=>v===null?doc[k]==null:v?.$gt?doc[k]>v.$gt:doc[k]===v);
function project(doc,projection){
 if(!doc)return null;if(!projection)return clone(doc);
 if(Object.values(projection).includes(1)){
  const out={};if(projection._id!==0)out._id=doc._id;
  for(const [k,v] of Object.entries(projection))if(v===1&&doc[k]!==undefined)out[k]=clone(doc[k]);return out;
 }
 const out=clone(doc);for(const [k,v]of Object.entries(projection))if(v===0)delete out[k];return out;
}
async function collection(name){
 if(!tables.has(name))tables.set(name,new Map());const table=tables.get(name);
 return {
  async insertOne(doc){if(table.has(doc._id)){const err=new Error('duplicate');err.code=11000;throw err;}table.set(doc._id,clone(doc));},
  async findOne(q,opt={}){return project([...table.values()].find(d=>match(d,q)),opt.projection);},
  async updateOne(q,update,opt={}){let doc=[...table.values()].find(d=>match(d,q));const existed=!!doc;if(!doc&&opt.upsert){doc={...q};table.set(doc._id,doc);}if(doc)Object.assign(doc,clone(update.$set||{}));return {matchedCount:+existed};},
  async findOneAndUpdate(q,update,opt={}){let doc=[...table.values()].find(d=>match(d,q));if(!doc&&opt.upsert){doc={...q,...update.$setOnInsert};table.set(doc._id,doc);}if(!doc)return null;Object.assign(doc,clone(update.$set||{}));for(const[k,v]of Object.entries(update.$inc||{}))doc[k]=(doc[k]||0)+v;return project(doc,opt.projection);},
  find(q,opt={}){let rows=[...table.values()].filter(d=>match(d,q)).map(d=>project(d,opt.projection));return{sort(){rows.sort((a,b)=>a._id.localeCompare(b._id));return this;},limit(n){rows=rows.slice(0,n);return this;},async toArray(){return rows;}};},
  aggregate(){return {async toArray(){const docs=[...table.values()];return docs.length?[{registered:docs.length,participated:docs.filter(d=>d.checkedInAt instanceof Date).length}]:[];}};}
 };
}
const dbPath=require.resolve('../server/db');require.cache[dbPath]={id:dbPath,filename:dbPath,loaded:true,exports:{config:{sessionSecret:'local-test-only',whatsapp:''},collection}};
const sessions=require('../server/sessions');const {handle}=require('../server/router');
const cookieFor=role=>{let c;sessions.signIn({headers:{}},{setHeader(_n,v){c=v.split(';')[0];}},role,role,'Test');return c;};
const owner=cookieFor(sessions.OWNER),customer=cookieFor(sessions.CUSTOMER);
const server=http.createServer(handle);
async function run(){
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 async function req(url,method='GET',data,cookie){const res=await fetch(base+url,{method,headers:{...(cookie?{cookie}:{}),...(data?{'content-type':'application/json'}:{})},body:data?JSON.stringify(data):undefined});return [res.status,await res.json(),res.headers.get('set-cookie')?.split(';')[0],res.headers.get('set-cookie')];}
 const registration='/api/council',access='/api/admin/council/reception-access',rx='/api/council/reception';
 const [,empty]=await req(registration+'/totals');assert.deepEqual([empty.registered,empty.participated],[0,0]);
 const payload={id:crypto.randomUUID(),name:'Test delegate',unit:'Unit A',sector:'Sector A',zone:'Zone A',phone:'+910000000000',photo:'data:image/jpeg;base64,'+Buffer.from([255,216,255,217]).toString('base64')};
 const [created,entry]=await req(registration,'POST',payload);assert.equal(created,201);assert.ok(entry.entryToken);assert.notEqual(entry.entryToken,payload.id);
 const [retry,again]=await req(registration,'POST',payload);assert.equal(retry,201);assert.equal(again.entryToken,entry.entryToken);
 const [,second]=await req(registration,'POST',{...payload,id:crypto.randomUUID(),name:'Second delegate'});assert.notEqual(second.entryToken,entry.entryToken);
 assert.equal((await req(rx+'/check-in','POST',{token:entry.entryToken}))[0],401);
 assert.equal((await req(access,'POST',{},customer))[0],401);
 const [generated,credentials]=await req(access,'POST',{},owner);assert.equal(generated,201);assert.equal(credentials.code.length,12);
 const stored=await (await collection('council_reception_settings')).findOne({_id:'reception'});assert.ok(stored.codeHash);assert.notEqual(stored.codeHash,credentials.code);
 assert.equal((await req(rx+'/login','POST',{code:'BADBADBADBAD'}))[0],401);
 const [authenticated,,staff,header]=await req(rx+'/login','POST',{code:credentials.code});assert.equal(authenticated,200);assert.match(header,/HttpOnly/);assert.match(header,/Path=\/api\/council\/reception/);
 assert.equal((await req('/api/admin/council','GET',undefined,staff))[0],401);assert.equal((await req('/api/admin/accounts','GET',undefined,staff))[0],401);
 assert.equal((await req(rx+'/check-in','POST',{token:'https://www.cricksha.com/annual-council'},staff))[1].status,'denied');
 assert.equal((await req(rx+'/check-in','POST',{token:payload.id},staff))[1].status,'denied');
 // Independent reception devices submit the same pass simultaneously.
 const [a,b]=await Promise.all([req(rx+'/check-in','POST',{token:'KCF-ENTRY:'+entry.entryToken},staff),req(rx+'/check-in','POST',{token:entry.entryToken},owner)]);
 assert.deepEqual([a[1].status,b[1].status].sort(),['already_in','approved']);
 assert.equal(a[1].name,'Test delegate');assert.equal(a[1].checkedInAt,b[1].checkedInAt);
 const [,totals]=await req(registration+'/totals');assert.deepEqual([totals.registered,totals.participated],[2,1]);assert.equal(Object.keys(totals).length,3);
 assert.equal((await req(rx+'/check-in','POST',{token:second.entryToken},staff))[1].status,'approved');
 const [,all]=await req(registration+'/totals');assert.deepEqual([all.registered,all.participated],[2,2]);
 // Existing delegate registration, without a QR, receives a stable token on owner reprint.
 const legacyId=crypto.randomUUID();await (await collection('council_delegates')).insertOne({_id:legacyId,name:'Existing delegate',unit:'Old',sector:'Old',zone:'Old',registeredAt:new Date()});
 const [issued,legacy]=await req('/api/admin/council/'+legacyId+'/entry-pass','POST',{},owner);assert.equal(issued,200);assert.ok(legacy.entryToken);
 assert.equal((await req('/api/admin/council/'+legacyId+'/entry-pass','POST',{},owner))[1].entryToken,legacy.entryToken);
 assert.equal((await req(rx+'/check-in','POST',{token:legacy.entryToken},staff))[1].status,'approved');
 const [,final]=await req(registration+'/totals');assert.deepEqual([final.registered,final.participated],[3,3]);
 await req(access,'POST',{},owner);assert.equal((await req(rx+'/me','GET',undefined,staff))[1].signedIn,false);
 assert.equal((await req(rx+'/check-in','POST',{token:entry.entryToken},staff))[0],401);
 await req(access,'DELETE',undefined,owner);
 assert.equal((await req(access,'GET',undefined,owner))[1].configured,false);
 // Verify the actual QR generator and decoder round-trip the exact entry token used on posters.
 const browser={console};browser.window=browser;browser.self=browser;vm.createContext(browser);
 vm.runInContext(fs.readFileSync(require.resolve('../public/js/council-qr.js'),'utf8'),browser);
 const q=browser.qrcode(0,'M');q.addData('KCF-ENTRY:'+entry.entryToken);q.make();
 const n=q.getModuleCount(),cell=8,size=(n+8)*cell,pixels=new Uint8ClampedArray(size*size*4).fill(255);
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){const r=Math.floor(y/cell)-4,c=Math.floor(x/cell)-4;if(r>=0&&c>=0&&r<n&&c<n&&q.isDark(r,c)){const i=(y*size+x)*4;pixels[i]=pixels[i+1]=pixels[i+2]=0;}}
 const qr=browser.jsQR(pixels,size,size);assert.equal(qr?.data,'KCF-ENTRY:'+entry.entryToken);
 console.log('PASS: automatic unique registration QR, safe retries, simultaneous scans, duplicate prevention, denied invalid QR, separate staff authentication, revoke/reset, legacy reprint, shared totals, and QR encoder/decoder round-trip.');
}
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>server.close());
