'use strict';

// Snackify has its own account collection and opaque, revocable session cookie.
// These credentials never create a CrickSha owner/customer session.
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { collection } = require('./db');
const { HttpError } = require('./errors');
const { clientIp, allow } = require('./sessions');
const scrypt = promisify(crypto.scrypt);
const COOKIE = 'snackify.team';
const PATH = '/api/snackify-team';
const SESSION_MS = 12 * 60 * 60 * 1000;
const check = (ok, message, status=400) => { if (!ok) throw new HttpError(status, message); };
const hash = token => crypto.createHash('sha256').update(token).digest('hex');
const username = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
const validName = value => /^[a-z0-9][a-z0-9._-]{2,39}$/.test(value);
const temporary = () => crypto.randomBytes(18).toString('base64url');
const passwordValid = value => typeof value === 'string' && value.length >= 12 && value.length <= 128;
const publicStaff = doc => ({
  username: doc._id, displayName: doc.displayName, enabled: doc.enabled,
  canEditProducts: doc.canEditProducts === true, mustChangePassword: doc.mustChangePassword === true
});
const staff = () => collection('snackify_staff');

async function passwordRecord(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return { salt, passwordHash: (await scrypt(password, salt, 64)).toString('hex') };
}
async function verify(password, doc) {
  // A missing account takes a password hash calculation too.
  const result = await scrypt(password, doc?.salt || '0'.repeat(32), 64);
  const expected = Buffer.from(doc?.passwordHash || '0'.repeat(128), 'hex');
  return result.length === expected.length && crypto.timingSafeEqual(result, expected) && !!doc;
}
function cookieParts(req) {
  const value = (req.headers.cookie || '').split(';').map(x=>x.trim()).find(x=>x.startsWith(COOKIE+'='));
  const [user, token, extra] = (value || '').slice(COOKIE.length+1).split(':');
  return !extra && validName(user || '') && /^[a-f0-9]{64}$/.test(token || '') ? { user, token } : null;
}
function setCookie(req,res,value,seconds) {
  const secure = req.socket?.encrypted || (req.headers['x-forwarded-proto'] || '').split(',')[0].trim()==='https' || process.env.VERCEL==='1';
  res.setHeader('Set-Cookie', COOKIE+'='+value+'; Path='+PATH+'; HttpOnly; SameSite=Strict; Max-Age='+seconds+(secure?'; Secure':''));
}
function newSession() {
  const token=crypto.randomBytes(32).toString('hex');
  return { token, fields: { sessionHash:hash(token), expiresAt:new Date(Date.now()+SESSION_MS) } };
}
async function session(req) {
  const parts = cookieParts(req);
  if (!parts) return null;
  const doc = await (await staff()).findOne({ _id:parts.user, enabled:true, sessionHash:hash(parts.token) });
  if (!doc || !(doc.expiresAt instanceof Date) || doc.expiresAt.getTime() <= Date.now()) return null;
  return doc;
}
async function login(req,res,body) {
  const user=username(body?.username), password=body?.password;
  check(validName(user) && typeof password==='string' && password.length<=128 && password.length>0,'Incorrect username or password.',401);
  const ip=clientIp(req);
  check(await allow('snackify-staff-ip|'+ip,30,5*60_000) && await allow('snackify-staff-user|'+ip+'|'+user,8,5*60_000),
    'Too many sign-in attempts. Please try again in a few minutes.',429);
  const table=await staff(), doc=await table.findOne({_id:user});
  check(await verify(password,doc) && doc.enabled===true,'Incorrect username or password.',401);
  const next=newSession();
  const result=await table.updateOne({_id:user,enabled:true,passwordHash:doc.passwordHash},{$set:next.fields});
  check(result.matchedCount===1,'Account changed. Please sign in again.',401);
  setCookie(req,res,user+':'+next.token,SESSION_MS/1000);
  return {signedIn:true,staff:publicStaff(doc)};
}
async function logout(req,res) {
  const parts=cookieParts(req);
  if(parts) await (await staff()).updateOne({_id:parts.user,sessionHash:hash(parts.token)},{$set:{sessionHash:null,expiresAt:null}});
  setCookie(req,res,'',0);
  return {signedIn:false};
}
async function changePassword(req,res,doc,body) {
  check(passwordValid(body?.newPassword),'Choose a password with 12–128 characters.');
  check(typeof body.currentPassword==='string' && body.currentPassword.length<=128,'Enter your current password.');
  check(body.newPassword!==body.currentPassword,'Choose a different password.');
  check(await allow('snackify-staff-password|'+doc._id,8,5*60_000),'Too many attempts. Try again later.',429);
  check(await verify(body.currentPassword,doc),'Current password is incorrect.');
  const next=newSession();
  const changed=await (await staff()).updateOne({_id:doc._id,enabled:true,sessionHash:doc.sessionHash,passwordHash:doc.passwordHash},
    {$set:{...await passwordRecord(body.newPassword),...next.fields,mustChangePassword:false,updatedAt:new Date()}});
  check(changed.matchedCount===1,'Your session changed. Please sign in again.',401);
  setCookie(req,res,doc._id+':'+next.token,SESSION_MS/1000);
  return {signedIn:true,staff:publicStaff({...doc,mustChangePassword:false})};
}
async function list() {
  const rows=await (await staff()).find({}, {projection:{passwordHash:0,salt:0,sessionHash:0}}).sort({_id:1}).limit(200).toArray();
  return {staff:rows.map(publicStaff)};
}
async function create(body) {
  const user=username(body?.username), displayName=typeof body?.displayName==='string'?body.displayName.trim():'';
  check(validName(user),'Username: 3–40 letters, numbers, periods, underscores or hyphens.');
  check(displayName.length>=1 && displayName.length<=80,'Enter a staff name (up to 80 characters).');
  check(typeof body.canEditProducts==='boolean','Choose product editing permissions.');
  const password=temporary();
  const doc={_id:user,displayName,enabled:true,canEditProducts:body.canEditProducts,mustChangePassword:true,
    ...await passwordRecord(password),sessionHash:null,expiresAt:null,createdAt:new Date(),updatedAt:new Date()};
  try { await (await staff()).insertOne(doc); } catch(e) { if(e.code===11000) throw new HttpError(409,'That staff username already exists.'); throw e; }
  return {staff:publicStaff(doc),temporaryPassword:password};
}
async function update(user,body) {
  check(validName(user),'Invalid username.');
  const changes={};
  if(body?.enabled!==undefined){check(typeof body.enabled==='boolean','Invalid enabled status.');changes.enabled=body.enabled;}
  if(body?.canEditProducts!==undefined){check(typeof body.canEditProducts==='boolean','Invalid permission.');changes.canEditProducts=body.canEditProducts;}
  check(Object.keys(changes).length,'No changes supplied.');
  if(changes.enabled===false){changes.sessionHash=null;changes.expiresAt=null;}
  const table=await staff();
  const result=await table.updateOne({_id:user},{$set:{...changes,updatedAt:new Date()}});
  check(result.matchedCount===1,'Staff account not found.',404);
  return {staff:publicStaff(await table.findOne({_id:user}))};
}
async function reset(user) {
  check(validName(user),'Invalid username.');
  const password=temporary(), table=await staff();
  const result=await table.updateOne({_id:user},{$set:{...await passwordRecord(password),mustChangePassword:true,sessionHash:null,expiresAt:null,updatedAt:new Date()}});
  check(result.matchedCount===1,'Staff account not found.',404);
  return {staff:publicStaff(await table.findOne({_id:user})),temporaryPassword:password};
}
module.exports={session,login,logout,changePassword,list,create,update,reset,publicStaff};
