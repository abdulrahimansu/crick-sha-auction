'use strict';
const crypto=require('node:crypto');
const {collection,config}=require('./db');
const sessions=require('./sessions');
const {HttpError}=require('./errors');
const COOKIE='council.reception';
const PATH='/api/council/reception';
const SETTINGS_ID='reception';
const TTL=12*60*60*1000;
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const sign=x=>crypto.createHmac('sha256',config.sessionSecret).update('council-reception:'+x).digest('base64url');
const safeEqual=(a,b)=>{const x=Buffer.from(a||''),y=Buffer.from(b||'');return x.length===y.length&&crypto.timingSafeEqual(x,y);};
const owner=req=>sessions.read(req)?.role===sessions.OWNER;
const settings=()=>collection('council_reception_settings');
function cookie(req,res,value,maxAge){
  const secure=req.socket?.encrypted||String(req.headers['x-forwarded-proto']||'').split(',')[0].trim()==='https'||process.env.VERCEL==='1';
  res.setHeader('Set-Cookie',COOKIE+'='+value+'; Path='+PATH+'; HttpOnly; SameSite=Strict; Max-Age='+maxAge+(secure?'; Secure':''));
}
async function generateCode(){
  const code=crypto.randomBytes(9).toString('base64url').toUpperCase();
  await (await settings()).updateOne({_id:SETTINGS_ID},{$set:{codeHash:hash(code),generation:crypto.randomUUID(),updatedAt:new Date()}},{upsert:true});
  return {code};
}
async function configured(){
  return {configured:!!(await (await settings()).findOne({_id:SETTINGS_ID}))?.codeHash};
}
async function revoke(){
  await (await settings()).updateOne({_id:SETTINGS_ID},{$set:{codeHash:null,generation:crypto.randomUUID(),updatedAt:new Date()}});
  return {configured:false};
}
async function authorized(req){
  if(owner(req))return true;
  const item=String(req.headers.cookie||'').split(';').map(p=>p.trim()).find(p=>p.startsWith(COOKIE+'='));
  const [payload,signature,extra]=String(item||'').slice(COOKIE.length+1).split('.');
  if(!payload||!signature||extra||!safeEqual(signature,sign(payload)))return false;
  let claims;try{claims=JSON.parse(Buffer.from(payload,'base64url').toString('utf8'));}catch{return false;}
  if(claims.role!=='council-reception'||typeof claims.exp!=='number'||claims.exp<=Date.now())return false;
  const doc=await (await settings()).findOne({_id:SETTINGS_ID},{projection:{generation:1,codeHash:1}});
  return !!doc?.codeHash&&doc.generation===claims.generation;
}
async function login(req,res,body){
  if(!await sessions.allow('council-reception|'+sessions.clientIp(req),12,5*60_000))throw new HttpError(429,'Too many attempts. Wait five minutes.');
  const code=typeof body?.code==='string'?body.code.trim().toUpperCase():'';
  if(!/^[A-Z0-9_-]{12}$/.test(code))throw new HttpError(401,'Incorrect reception access code.');
  const doc=await (await settings()).findOne({_id:SETTINGS_ID});
  if(!doc?.codeHash||!safeEqual(hash(code),doc.codeHash))throw new HttpError(401,'Incorrect reception access code.');
  const payload=Buffer.from(JSON.stringify({role:'council-reception',generation:doc.generation,exp:Date.now()+TTL})).toString('base64url');
  cookie(req,res,payload+'.'+sign(payload),TTL/1000);return {signedIn:true,owner:false};
}
function logout(req,res){cookie(req,res,'',0);return {signedIn:false};}
module.exports={owner,generateCode,configured,revoke,authorized,login,logout};
