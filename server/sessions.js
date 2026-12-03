'use strict';

const crypto = require('crypto');
const { config, collection } = require('./db');

const COOKIE = 'cricksha.session';
const HOURS_12 = 12 * 60 * 60 * 1000;
const OWNER = 'owner';
const CUSTOMER = 'customer';

const sign = (payload) => crypto.createHmac('sha256', config.sessionSecret).update(payload).digest('base64url');

/** Sets the sign-in cookie: a signed token holding the role, id and name (no server-side session store needed). */
function signIn(req, res, role, id, name) {
  const payload = Buffer.from(JSON.stringify({ r: role, i: id, n: name, e: Date.now() + HOURS_12 })).toString('base64url');
  const secure = (req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE}=${payload}.${sign(payload)}; Path=/; HttpOnly; SameSite=Lax${secure}`);
}

function signOut(res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

/** Returns { role, id, name } for a valid, unexpired cookie, otherwise null. */
function read(req) {
  const header = req.headers.cookie || '';
  const match = header.split(';').map((part) => part.trim()).find((part) => part.startsWith(COOKIE + '='));
  if (!match) return null;
  const [payload, signature] = match.slice(COOKIE.length + 1).split('.');
  if (!payload || !signature) return null;
  const expected = sign(payload);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data || typeof data.e !== 'number' || data.e < Date.now()) return null;
    return { role: data.r, id: data.i, name: data.n };
  } catch { return null; }
}

/** The visitor's address as the hosting platform reports it. */
function clientIp(req) {
  return (req.headers['x-real-ip'] || '').toString().trim()
    || (req.headers['x-forwarded-for'] || '').toString().split(',')[0].trim()
    || req.socket?.remoteAddress
    || 'unknown';
}

// ---- Shared limits (kept in the database, because every request may run on a different server instance) ----

/** Fixed-window counter: allows `limit` calls per `windowMs` for the key. */
async function allow(key, limit, windowMs) {
  const bucket = Math.floor(Date.now() / windowMs);
  const counters = await collection('ratelimits');
  const doc = await counters.findOneAndUpdate(
    { _id: `rate|${key}|${bucket}` },
    { $inc: { count: 1 }, $setOnInsert: { expireAt: new Date((bucket + 1) * windowMs + 60_000) } },
    { upsert: true, returnDocument: 'after' });
  return (doc?.count ?? 1) <= limit;
}

const throttleId = (key) => `throttle|${key}`;

async function throttleBlocked(key) {
  const doc = await (await collection('ratelimits')).findOne({ _id: throttleId(key) });
  return !!doc?.until && doc.until.getTime() > Date.now();
}

/** Counts a failed sign-in; after `limit` failures the key is blocked for five minutes. */
async function throttleFail(key, limit) {
  const counters = await collection('ratelimits');
  const doc = await counters.findOneAndUpdate(
    { _id: throttleId(key) },
    { $inc: { fails: 1 }, $set: { expireAt: new Date(Date.now() + 60 * 60 * 1000) } },
    { upsert: true, returnDocument: 'after' });
  if ((doc?.fails ?? 1) >= limit)
    await counters.updateOne({ _id: throttleId(key) }, { $set: { fails: 0, until: new Date(Date.now() + 5 * 60 * 1000) } });
}

async function throttleReset(key) {
  await (await collection('ratelimits')).deleteOne({ _id: throttleId(key) });
}

module.exports = {
  OWNER, CUSTOMER, signIn, signOut, read, clientIp, allow, throttleBlocked, throttleFail, throttleReset
};
