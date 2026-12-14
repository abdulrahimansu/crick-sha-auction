'use strict';

const { createHash, createHmac, timingSafeEqual } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { config } = require('./db');

const COOKIE = 'cricksha.surprise';
const ACCESS_MS = 12 * 60 * 60 * 1000;
const photos = new Map([
  ['photo', 'wedding.jpg'], ['vows', 'vows.jpg'], ['cake', 'cake.jpg'],
  ['flowers', 'flowers.jpg'], ['candles', 'candles.jpg']
]);

const code = () => process.env.SURPRISE_ACCESS_CODE || '';
const enabled = () => Boolean(code());
const digest = value => createHash('sha256').update(value).digest();
const signature = expires => createHmac('sha256', config.sessionSecret)
  .update(JSON.stringify(['surprise', code(), expires])).digest('hex');

function checkCode(guess) {
  return enabled() && typeof guess === 'string' && guess.length <= 100
    && timingSafeEqual(digest(guess.trim()), digest(code()));
}

function grant(req, res) {
  const expires = String(Date.now() + ACCESS_MS);
  const secure = req.headers['x-forwarded-proto']?.split(',')[0].trim() === 'https' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE}=${expires}.${signature(expires)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${ACCESS_MS / 1000}${secure}`);
}

function hasAccess(req) {
  if (!enabled()) return false;
  const stored = (req.headers.cookie || '').split(';').map(part => part.trim())
    .find(part => part.startsWith(COOKIE + '='));
  const [expires, signed, extra] = (stored?.slice(COOKIE.length + 1) || '').split('.');
  if (!/^\d{13}$/.test(expires) || Date.now() >= Number(expires) || extra !== undefined || !/^[a-f0-9]{64}$/.test(signed || '')) return false;
  return timingSafeEqual(Buffer.from(signed, 'hex'), Buffer.from(signature(expires), 'hex'));
}

function sendPrivate(res, type, content) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Type', type);
  res.end(content);
}

function serve(res, photoId, shared = false) {
  const photo = photos.get(photoId);
  const file = path.join(__dirname, 'surprise', photo || 'preview.html');
  if (photo) return sendPrivate(res, 'image/jpeg', readFileSync(file));
  const html = readFileSync(file, 'utf8');
  const page = shared ? html.replace(/<header class="owner">.*?<\/header>/s, '')
    .replaceAll('/api/admin/surprise/', '/api/surprise/') : html;
  return sendPrivate(res, 'text/html; charset=utf-8', page);
}

function gate(res) {
  sendPrivate(res, 'text/html; charset=utf-8', readFileSync(path.join(__dirname, 'surprise', 'gate.html')));
}

module.exports = { photos, enabled, checkCode, grant, hasAccess, serve, gate };
