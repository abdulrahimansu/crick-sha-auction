'use strict';

const { randomUUID, randomBytes, createHash, timingSafeEqual } = require('node:crypto');
const { collection } = require('./db');
const { HttpError } = require('./errors');

const PAGE_SIZE = 40;
const PHOTO_LIMIT = 360000;
const fields = ['name', 'zone', 'sector', 'unit', 'phone'];
const ZONES = ['Muscat','Bausher','Sohar','Nizwa','Salalah','Sur'];
const registrationId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

async function register(body) {
  if (typeof body?.id !== 'string' || !registrationId.test(body.id)) {
    throw new HttpError(400, 'Invalid registration ID. Reload the form and try again.');
  }
  const details = {};
  for (const field of fields) {
    const value = typeof body[field] === 'string' ? body[field].trim() : '';
    if (!value || value.length > (field === 'phone' ? 30 : 100) || /[\x00-\x1f\x7f]/.test(value)) {
      throw new HttpError(400, `Enter a valid ${field === 'phone' ? 'phone number' : field}.`);
    }
    details[field] = value;
  }
  const zone=ZONES.find(name=>zoneKey(name)===zoneKey(details.zone));
  if(!zone)throw new HttpError(400,'Select one of the six official zones.');
  details.zone=zone;
  const phone = details.phone.replace(/[ ().-]/g, '');
  if (!/^\+?[0-9]{7,15}$/.test(phone)) throw new HttpError(400, 'Enter a valid phone number.');
  const encoded = typeof body.photo === 'string' && body.photo.length <= PHOTO_LIMIT
    && /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(body.photo);
  const photo = encoded && Buffer.from(encoded[1], 'base64');
  if (!photo || photo.length < 4 || photo[0] !== 255 || photo[1] !== 216
      || photo[2] !== 255 || photo.at(-2) !== 255 || photo.at(-1) !== 217) {
    throw new HttpError(400, 'Add a valid delegate photo.');
  }
  const id = body.id.toLowerCase();
  const delegates = await collection('council_delegates');
  const entry = { _id: id, ...details, jpeg: photo.toString('base64'), registeredAt: new Date(), entryToken: randomUUID() };
  try {
    await delegates.insertOne(entry);
  } catch (error) {
    if (error?.code !== 11000) throw error;
    const saved = await delegates.findOne({ _id: id });
    if (!saved || fields.some(field => field==='zone'?zoneKey(saved[field])!==zoneKey(entry[field]):saved[field]!==entry[field]) || saved.jpeg !== entry.jpeg) {
      throw new HttpError(409, 'This registration was already saved. Reload the form to register another delegate.');
    }
    // Retry of the same registration returns the same QR, even for older registrations.
    const prior=await ensureEntryPass(id);
    return {saved:true,entryToken:prior.entryToken};
  }
  return {saved:true,entryToken:entry.entryToken};
}

async function list(after) {
  if (after && !registrationId.test(after)) throw new HttpError(400, 'Invalid delegate list cursor.');
  const delegates = await collection('council_delegates');
  const filter = after ? { _id: { $gt: after } } : {};
  const rows = await delegates.find(filter, { projection: { jpeg: 0 } })
    .sort({ _id: 1 }).limit(PAGE_SIZE + 1).toArray();
  const hasMore = rows.length > PAGE_SIZE;
  const items = rows.slice(0, PAGE_SIZE);
  return { items, next: hasMore ? items.at(-1)._id : null };
}

async function photo(id) {
  if (!registrationId.test(id || '')) throw new HttpError(404, 'Delegate photo not found.');
  const delegates = await collection('council_delegates');
  const result = await delegates.findOne({ _id: id }, { projection: { jpeg: 1 } });
  if (!result?.jpeg) throw new HttpError(404, 'Delegate photo not found.');
  return Buffer.from(result.jpeg, 'base64');
}

// Existing registrations keep their identity; issue a persistent token when the owner
// downloads a replacement poster. No manual approval step is required.
async function ensureEntryPass(id) {
  if (typeof id!=='string'||!registrationId.test(id)) throw new HttpError(404,'Delegate not found.');
  const delegates=await collection('council_delegates');
  await delegates.updateOne({_id:id.toLowerCase(),entryToken:null},{$set:{entryToken:randomUUID()}});
  const entry=await delegates.findOne({_id:id.toLowerCase()},{projection:{jpeg:0}});
  if(!entry)throw new HttpError(404,'Delegate not found.');
  return entry;
}
function scanResult(entry,status) {
  return {status,name:entry.name,checkedInAt:entry.checkedInAt,unit:entry.unit,sector:entry.sector,zone:entry.zone};
}
async function checkIn(raw) {
  const token=typeof raw==='string'?raw.trim().replace(/^KCF-ENTRY:/i,'').toLowerCase():'';
  if(!registrationId.test(token))return {status:'denied',message:'Scan the personal entry QR printed on the delegate poster.'};
  const delegates=await collection('council_delegates');
  const projection={_id:0,name:1,unit:1,sector:1,zone:1,checkedInAt:1};
  // One atomic conditional write across all reception devices; prevents double-counting.
  const entry=await delegates.findOneAndUpdate({entryToken:token,checkedInAt:null},
    {$set:{checkedInAt:new Date()}},{returnDocument:'after',projection});
  if(entry)return scanResult(entry,'approved');
  const previous=await delegates.findOne({entryToken:token},{projection});
  if(previous?.checkedInAt)return scanResult(previous,'already_in');
  return {status:'denied',message:'No registered delegate matches this entry QR.'};
}
// Owner corrections use the same check-in timestamp as reception, exports and totals.
async function setAttendance(id, body) {
  if (typeof id!=='string'||!registrationId.test(id)) throw new HttpError(404,'Delegate not found.');
  const status=body?.status;
  if (status!=='registered'&&status!=='participated')
    throw new HttpError(400,'Choose Participated or Yet to arrive.');
  const delegates=await collection('council_delegates');
  const key={_id:id.toLowerCase()};
  const projection={_id:1,checkedInAt:1};
  // Preserve the original timestamp if already present. The QR token never changes.
  const entry=status==='registered'
    ? await delegates.findOneAndUpdate(key,{$set:{checkedInAt:null}},{returnDocument:'after',projection})
    : await delegates.findOneAndUpdate({...key,checkedInAt:null},{$set:{checkedInAt:new Date()}},{returnDocument:'after',projection})
      || await delegates.findOne(key,{projection});
  if(!entry)throw new HttpError(404,'Delegate not found.');
  return {id:entry._id,checkedInAt:entry.checkedInAt??null,status:entry.checkedInAt?'participated':'registered'};
}
async function remove(id) {
  if(typeof id!=='string'||!registrationId.test(id))throw new HttpError(404,'Delegate not found.');
  const delegates=await collection('council_delegates');
  const result=await delegates.deleteOne({_id:id.toLowerCase()});
  if(!result.deletedCount)throw new HttpError(404,'Delegate not found.');
  return {deleted:true};
}
// Only non-photo, non-secret fields enter the owner export. CSV cells are escaped
// for Excel (including spreadsheet formula injection from user-entered names).
function csvCell(value) {
  let text=String(value??'');
  if (/^[\s]*[=+@-]/.test(text) || /^[\t\r\n]/.test(text) || /^0\d+$/.test(text)) text="'"+text;
  return '"'+text.replace(/"/g,'""')+'"';
}
const exportTime=new Intl.DateTimeFormat('en-GB',{dateStyle:'short',timeStyle:'medium',timeZone:'Asia/Muscat'});
function dateText(value){return value instanceof Date&&Number.isFinite(+value)?exportTime.format(value):'';}
async function exportCsv(participatedOnly=false) {
  const delegates=await collection('council_delegates');
  const rows=await delegates.find(participatedOnly?{checkedInAt:{$type:'date'}}:{},{projection:{_id:1,name:1,unit:1,sector:1,zone:1,phone:1,registeredAt:1,checkedInAt:1}})
    .sort({zone:1,sector:1,unit:1,name:1,_id:1}).toArray();
  const header=['No.','Name','Zone','Sector','Unit','Phone','Attendance status','Registered at (Oman time)','Checked in at (Oman time)'];
  return '\uFEFF'+[header,...rows.map((d,i)=>[i+1,d.name,d.zone,d.sector,d.unit,d.phone,dateText(d.checkedInAt)?'Participated':'Yet to arrive',dateText(d.registeredAt),dateText(d.checkedInAt)])]
    .map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n';
}
function zoneName(value){return typeof value==='string'?value.trim().replace(/\s+/g,' '):'';}
function zoneKey(value){
  const key=zoneName(value).toLowerCase().replace(/^zone\s+|\s+zone$/g,'').trim();
  return ['bawshar','bousher','bosher','bausher'].includes(key)?'bausher':key;
}
// Dedicated read-only presentation credential; never grants reception or admin
// access. Store only the hash and allow the owner to rotate/revoke the link.
const screenSettings=()=>collection('council_reception_settings');
const screenHash=value=>createHash('sha256').update(value).digest('hex');
async function presentationConfigured(){
  const doc=await (await screenSettings()).findOne({_id:'presentation'},{projection:{keyHash:1}});
  return {configured:!!doc?.keyHash};
}
async function createPresentation(){
  const key=randomBytes(32).toString('base64url');
  await (await screenSettings()).updateOne({_id:'presentation'},{$set:{keyHash:screenHash(key),updatedAt:new Date()}},{upsert:true});
  return {key};
}
async function revokePresentation(){
  await (await screenSettings()).updateOne({_id:'presentation'},{$set:{keyHash:null,updatedAt:new Date()}});
  return {configured:false};
}
async function presentationAuthorized(key){
  if(typeof key!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(key))return false;
  const doc=await (await screenSettings()).findOne({_id:'presentation'},{projection:{keyHash:1}});
  if(typeof doc?.keyHash!=='string'||!/^[0-9a-f]{64}$/.test(doc.keyHash))return false;
  return timingSafeEqual(Buffer.from(doc.keyHash,'hex'),Buffer.from(screenHash(key),'hex'));
}
async function presentationRoster(){
  const delegates=await collection('council_delegates');
  const rows=await delegates.find({},{projection:{_id:1,name:1,zone:1,checkedInAt:1}}).toArray();
  // Earliest successful check-in comes first across every zone. Pending
  // delegates follow, ordered by zone and name. Resetting attendance moves
  // the delegate back to pending; a new scan establishes a new arrival time.
  const normalized=rows.map(row=>({
    id:String(row._id),
    name:typeof row.name==='string'?row.name.trim():'',
    zone:ZONES.find(z=>zoneKey(z)===zoneKey(row.zone))||zoneName(row.zone)||'Not specified',
    arrivedAt:row.checkedInAt instanceof Date&&Number.isFinite(+row.checkedInAt)?+row.checkedInAt:Infinity
  })).filter(row=>row.name);
  const zoneIndex=zone=>{const i=ZONES.indexOf(zone);return i<0?ZONES.length:i;};
  normalized.sort((a,b)=>(a.arrivedAt===b.arrivedAt?0:a.arrivedAt<b.arrivedAt?-1:1)
    ||zoneIndex(a.zone)-zoneIndex(b.zone)||a.zone.localeCompare(b.zone)||a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
  // The screen credential still receives only the two display fields.
  return {items:normalized.map(({name,zone})=>({name,zone}))};
}
async function totals() {
  const delegates=await collection('council_delegates');
  // Aggregate by zone once, then sum the same rows for the overall totals.
  // Six official zones always appear, including those with zero delegates.
  const rows=await delegates.aggregate([{$group:{_id:'$zone',registered:{$sum:1},participated:{$sum:{$cond:[{$eq:[{$type:'$checkedInAt'},'date']},1,0]}}}}]).toArray();
  const groups=new Map(ZONES.map(name=>[zoneKey(name),{zone:name,registered:0,participated:0}]));
  let registered=0,participated=0;const other={zone:'Other / unassigned',registered:0,participated:0};
  for(const row of rows){
    registered+=row.registered;participated+=row.participated;
    const label=zoneName(row._id),key=zoneKey(label);
    if(!groups.has(key)){other.registered+=row.registered;other.participated+=row.participated;continue;}
    const group=groups.get(key);group.registered+=row.registered;group.participated+=row.participated;
  }
  const zones=[...groups.values()];
  if(other.registered)zones.push(other);
  return {registered,participated,zones,updatedAt:new Date().toISOString()};
}
module.exports = { register, list, photo, ensureEntryPass, checkIn, setAttendance, remove, totals, exportCsv, presentationConfigured, createPresentation, revokePresentation, presentationAuthorized, presentationRoster };
