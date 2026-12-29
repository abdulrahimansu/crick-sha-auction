'use strict';
const assert=require('node:assert/strict'),http=require('node:http'),crypto=require('node:crypto'),fs=require('node:fs'),vm=require('node:vm');
const tables=new Map();
const clone=v=>v==null?v:structuredClone(v);
const match=(doc,query)=>Object.entries(query).every(([k,v])=>v===null?doc[k]==null:v?.$gt?doc[k]>v.$gt:v?.$type==='date'?doc[k] instanceof Date:doc[k]===v);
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
  async deleteOne(q){const doc=[...table.values()].find(d=>match(d,q));return {deletedCount:doc&&table.delete(doc._id)?1:0};},
  async updateOne(q,update,opt={}){let doc=[...table.values()].find(d=>match(d,q));const existed=!!doc;if(!doc&&opt.upsert){doc={...q};table.set(doc._id,doc);}if(doc)Object.assign(doc,clone(update.$set||{}));return {matchedCount:+existed};},
  async findOneAndUpdate(q,update,opt={}){let doc=[...table.values()].find(d=>match(d,q));if(!doc&&opt.upsert){doc={...q,...update.$setOnInsert};table.set(doc._id,doc);}if(!doc)return null;Object.assign(doc,clone(update.$set||{}));for(const[k,v]of Object.entries(update.$inc||{}))doc[k]=(doc[k]||0)+v;return project(doc,opt.projection);},
  find(q,opt={}){let rows=[...table.values()].filter(d=>match(d,q)).map(d=>project(d,opt.projection));return{sort(){rows.sort((a,b)=>a._id.localeCompare(b._id));return this;},limit(n){rows=rows.slice(0,n);return this;},async toArray(){return rows;}};},
  aggregate(pipeline){assert.equal(pipeline[0].$group._id,'$zone');return {async toArray(){const map=new Map();for(const doc of table.values()){const row=map.get(doc.zone)||{_id:doc.zone,registered:0,participated:0};row.registered++;row.participated+=+(doc.checkedInAt instanceof Date);map.set(doc.zone,row);}return [...map.values()];}};}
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
 const [,empty]=await req(registration+'/totals');assert.deepEqual([empty.registered,empty.participated],[0,0]);assert.deepEqual(empty.zones.map(z=>z.zone),['Muscat','Bausher','Sohar','Nizwa','Salalah','Sur']);assert.ok(empty.zones.every(z=>z.registered===0&&z.participated===0));
 const payload={id:crypto.randomUUID(),name:'Test delegate',unit:'Unit A',sector:'Sector A',zone:'Muscat',phone:'+910000000000',photo:'data:image/jpeg;base64,'+Buffer.from([255,216,255,217]).toString('base64')};
 assert.equal((await req(registration,'POST',{...payload,zone:'invalid zone'}))[0],400);
 const [created,entry]=await req(registration,'POST',payload);assert.equal(created,201);assert.ok(entry.entryToken);assert.notEqual(entry.entryToken,payload.id);
 const [retry,again]=await req(registration,'POST',payload);assert.equal(retry,201);assert.equal(again.entryToken,entry.entryToken);
 const [,second]=await req(registration,'POST',{...payload,id:crypto.randomUUID(),name:'=Second delegate',zone:'Sohar'});assert.notEqual(second.entryToken,entry.entryToken);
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
 const [,totals]=await req(registration+'/totals');assert.deepEqual([totals.registered,totals.participated],[2,1]);assert.equal(Object.keys(totals).length,4);
 assert.deepEqual(totals.zones.filter(z=>z.registered),[{zone:'Muscat',registered:1,participated:1},{zone:'Sohar',registered:1,participated:0}]);
 // Export is strictly owner-only, includes all pages, and contains no photographs or entry tokens.
 const exportUrl=base+'/api/admin/council/export';
 for(const cookie of [undefined,staff,customer])assert.equal((await fetch(exportUrl,{headers:cookie?{cookie}:{}})).status,401);
 const csvResponse=await fetch(exportUrl,{headers:{cookie:owner}});assert.equal(csvResponse.status,200);assert.match(csvResponse.headers.get('content-type'),/text\/csv/);
 assert.match(csvResponse.headers.get('content-disposition'),/annual-council-delegates\.csv/);
 const csv=await csvResponse.text();assert.ok(csv.includes('Test delegate'));assert.ok(csv.includes("'=Second delegate"));assert.ok(csv.includes('Yet to arrive'));assert.ok(!csv.includes(entry.entryToken)&&!csv.includes('base64')&&!csv.includes('jpeg'));
 const participantResponse=await fetch(exportUrl+'?scope=participated',{headers:{cookie:owner}});
 const participantCsv=await participantResponse.text();assert.ok(participantCsv.includes('Test delegate')&&!participantCsv.includes('Second delegate'));assert.match(participantResponse.headers.get('content-disposition'),/annual-council-participants\.csv/);
 assert.equal((await req(rx+'/check-in','POST',{token:second.entryToken},staff))[1].status,'approved');
 const [,all]=await req(registration+'/totals');assert.deepEqual([all.registered,all.participated],[2,2]);
 // Existing delegate registration, without a QR, receives a stable token on owner reprint.
 const legacyId=crypto.randomUUID();await (await collection('council_delegates')).insertOne({_id:legacyId,name:'Existing delegate',unit:'Old',sector:'Old',zone:'  Bawshar Zone ',registeredAt:new Date()});
 const [issued,legacy]=await req('/api/admin/council/'+legacyId+'/entry-pass','POST',{},owner);assert.equal(issued,200);assert.ok(legacy.entryToken);
 assert.equal((await req('/api/admin/council/'+legacyId+'/entry-pass','POST',{},owner))[1].entryToken,legacy.entryToken);
 assert.equal((await req(rx+'/check-in','POST',{token:legacy.entryToken},staff))[1].status,'approved');
 const [,final]=await req(registration+'/totals');assert.deepEqual([final.registered,final.participated],[3,3]);assert.deepEqual(final.zones.find(z=>z.zone==='Bausher'),{zone:'Bausher',registered:1,participated:1});
 const unmatched=crypto.randomUUID();await (await collection('council_delegates')).insertOne({_id:unmatched,name:'Unmatched legacy',unit:'Old',sector:'Old',zone:'Unknown zone',registeredAt:new Date()});const [,withOther]=await req(registration+'/totals');assert.deepEqual(withOther.zones.at(-1),{zone:'Other / unassigned',registered:1,participated:0});assert.deepEqual([withOther.registered,withOther.participated],[4,3]);
 // Owner-only attendance corrections and permanent removal use the same data as QR and totals.
 const management='/api/admin/council/'+payload.id, attendance=management+'/attendance';
 for(const cookie of [undefined,staff,customer]){
   assert.equal((await req(attendance,'PATCH',{status:'registered'},cookie))[0],401);
   assert.equal((await req(management,'DELETE',undefined,cookie))[0],401);
 }
 for(const [url,method,body] of [[attendance,'PATCH',{status:'registered'}],[management,'DELETE',undefined]]){
   const response=await fetch(base+url,{method,headers:{cookie:owner,origin:'https://untrusted.example','content-type':'application/json'},body:body&&JSON.stringify(body)});
   assert.equal(response.status,403);
 }
 assert.equal((await req(attendance,'PATCH',{status:'invalid'},owner))[0],400);
 assert.equal((await req('/api/admin/council/invalid/attendance','PATCH',{status:'registered'},owner))[0],404);
 assert.equal((await req('/api/admin/council/invalid','DELETE',undefined,owner))[0],404);
 const [reset,corrected]=await req(attendance,'PATCH',{status:'registered'},owner);
 assert.equal(reset,200);assert.equal(corrected.checkedInAt,null);assert.equal(corrected.status,'registered');
 const [,resetTotals]=await req(registration+'/totals');
 assert.deepEqual([resetTotals.registered,resetTotals.participated],[4,2]);
 assert.deepEqual(resetTotals.zones.find(z=>z.zone==='Muscat'),{zone:'Muscat',registered:1,participated:0});
 assert.ok(!(await (await fetch(exportUrl+'?scope=participated',{headers:{cookie:owner}})).text()).includes('Test delegate'));
 assert.equal((await req(rx+'/check-in','POST',{token:entry.entryToken},staff))[1].status,'approved');
 assert.equal((await req(rx+'/check-in','POST',{token:entry.entryToken},staff))[1].status,'already_in');
 // Manual check-in preserves the QR token and original timestamp on repeated updates.
 await req(attendance,'PATCH',{status:'registered'},owner);
 const [marked,manual]=await req(attendance,'PATCH',{status:'participated'},owner);
 assert.equal(marked,200);assert.equal(manual.status,'participated');assert.ok(manual.checkedInAt);
 assert.equal((await req(attendance,'PATCH',{status:'participated'},owner))[1].checkedInAt,manual.checkedInAt);
 assert.equal((await req(rx+'/check-in','POST',{token:entry.entryToken},staff))[1].status,'already_in');
 const [,manualTotals]=await req(registration+'/totals');assert.deepEqual([manualTotals.registered,manualTotals.participated],[4,3]);
 assert.equal((await req(management+'/entry-pass','POST',{},owner))[1].entryToken,entry.entryToken);
 assert.equal((await req(management,'DELETE',undefined,owner))[0],200);
 assert.equal((await req(management,'DELETE',undefined,owner))[0],404);
 assert.equal((await req(attendance,'PATCH',{status:'participated'},owner))[0],404);
 assert.equal((await req(management+'/entry-pass','POST',{},owner))[0],404);
 assert.equal((await fetch(base+management+'/photo',{headers:{cookie:owner}})).status,404);
 assert.equal((await req(rx+'/check-in','POST',{token:entry.entryToken},staff))[1].status,'denied');
 const [,deletedTotals]=await req(registration+'/totals');assert.deepEqual([deletedTotals.registered,deletedTotals.participated],[3,2]);
 assert.deepEqual(deletedTotals.zones.find(z=>z.zone==='Muscat'),{zone:'Muscat',registered:0,participated:0});
 assert.ok(!(await (await fetch(exportUrl,{headers:{cookie:owner}})).text()).includes('Test delegate'));
 assert.ok(!(await req('/api/admin/council','GET',undefined,owner))[1].items.some(d=>d._id===payload.id));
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
 // Exercise the actual reception client with controlled camera/QR frames. The
 // stream must be released before the request, then explicitly reopened.
 const nodes=new Map();let scheduled,stopped=0,opened=0,scans=0,checkRelease;
 function element(id){if(!nodes.has(id))nodes.set(id,{id,hidden:false,textContent:'',className:'',disabled:false,srcObject:null,readyState:2,videoWidth:640,videoHeight:480,play:async()=>{},classList:{add(){}},getContext:()=>({})});return nodes.get(id);}
 const client={console,URLSearchParams,Intl,Date,location:{search:'?view=reception'},document:{body:element('body'),getElementById:element,createElement:element},navigator:{mediaDevices:{async getUserMedia(){opened++;return {getTracks:()=>[{stop(){stopped++;}}]};}}},qrcode(){},jsQR(){},BarcodeDetector:class{static async getSupportedFormats(){return ['qr_code'];}async detect(){return [{rawValue:'KCF-ENTRY:test'}];}},requestAnimationFrame(fn){scheduled=fn;return 1;},cancelAnimationFrame(){scheduled=undefined;},fetch:async(url)=>{
   if(url.endsWith('/me'))return {ok:true,json:async()=>({signedIn:true,owner:false})};
   if(url.endsWith('/check-in')){assert.equal(stopped,opened,'Camera must be stopped before check-in');assert.equal(element('camera-wrap').hidden,true);scans++;return new Promise(resolve=>{checkRelease=()=>resolve({ok:true,json:async()=>({status:scans===1?'approved':'already_in',name:'Demo'})});});}
   throw new Error('Unexpected URL: '+url);
 },addEventListener(){}};
 client.window=client;vm.createContext(client);vm.runInContext(fs.readFileSync(require.resolve('../public/js/council.js'),'utf8').replace(/^import[^\n]*\n/,''),client);
 const tick=()=>new Promise(resolve=>setImmediate(resolve));
 await tick();assert.equal(element('scanner').hidden,false);
 for(let i=0;i<2;i++){
  await element('reception-camera').onclick();assert.equal(opened,i+1);assert.equal(element('camera-wrap').hidden,false);assert.equal(typeof scheduled,'function');
  const frame=scheduled;frame(200);await tick();assert.equal(stopped,i+1);assert.equal(scans,i+1);assert.equal(element('reception-camera').disabled,true);assert.equal(scheduled,undefined);
  checkRelease();await tick();assert.equal(element('scan-title').textContent,i===0?'APPROVED · CHECKED IN':'ALREADY IN');assert.equal(element('reception-camera').textContent,'Scan next delegate');assert.equal(element('reception-camera').disabled,false);assert.equal(scheduled,undefined);
 }
 // Actual delegate-row controls: cancel is non-destructive, selection saves and
 // deletion requires explicit confirmation before any API call.
 const node=tag=>({tag,children:[],listeners:{},append(...children){this.children.push(...children);},setAttribute(){},addEventListener(event,fn){this.listeners[event]=fn;}});
 let confirmed=false,rejectMutation=false;const mutations=[];
 client.document.createElement=node;client.confirm=()=>confirmed;
 client.testDelegate={_id:payload.id,name:payload.name,checkedInAt:manual.checkedInAt};
 client.testStatus={textContent:''};client.testMutate=async(url,options)=>{if(rejectMutation)throw Error('Save failed');mutations.push([url,options]);};
 const testRow=vm.runInContext('delegateRow(testDelegate,testStatus,testMutate)',client);
 const [select,deleteButton]=testRow.children.at(-1).children[0].children;
 assert.equal(select.value,'participated');assert.equal(deleteButton.textContent,'Delete delegate');
 select.value='registered';await select.listeners.change();assert.equal(select.value,'participated');assert.equal(mutations.length,0);
 await deleteButton.listeners.click();assert.equal(mutations.length,0);
 confirmed=true;rejectMutation=true;select.value='registered';await select.listeners.change();assert.equal(select.value,'participated');assert.equal(client.testStatus.textContent,'Save failed');
 rejectMutation=false;select.value='registered';await select.listeners.change();assert.equal(mutations[0][0],attendance);assert.equal(mutations[0][1].method,'PATCH');assert.equal(JSON.parse(mutations[0][1].body).status,'registered');
 await deleteButton.listeners.click();assert.equal(mutations[1][0],management);assert.equal(mutations[1][1].method,'DELETE');
 console.log('PASS: automatic unique registration QR, safe retries, simultaneous scans, duplicate prevention, denied invalid QR, separate staff authentication, revoke/reset, legacy reprint, shared zone totals, owner-only attendance reset, manual check-in, deletion and CSV, QR encoder/decoder round-trip, camera release / explicit restart, and delegate management confirmations.');
}
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>server.close());
