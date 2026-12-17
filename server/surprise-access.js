'use strict';

const { scryptSync, createHmac, timingSafeEqual } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { config, collection } = require('./db');
const { HttpError } = require('./errors');

const COOKIE = 'cricksha.surprise';
const REVEAL_COOKIE = 'cricksha.surprise-reveal';
const REVEAL_MS = 60_000;
const ACCESS_MS = 12 * 60 * 60 * 1000;
const photos = new Map([
  ['photo', 'wedding.jpg'], ['vows', 'vows.jpg'], ['cake', 'cake.jpg'],
  ['flowers', 'flowers.jpg'], ['candles', 'candles.jpg'],
  ['portrait', null], ['slideshow', null]
]);
const slideIds = Array.from({ length: 9 }, (_, index) => `portrait-${index + 2}`);
slideIds.forEach(id => photos.set(id, null));

const DEFAULT_CODE_DIGEST = Buffer.from('0bf15d8a1856cbcb48cb173d0f41794718d57b35be4e375383e16c09831f6120', 'hex');
const digest = value => scryptSync(value, 'cricksha-surprise-v1', 32);
const codeDigest = () => {
  const override = process.env.SURPRISE_ACCESS_CODE;
  if (override === undefined) return DEFAULT_CODE_DIGEST;
  return override ? digest(override) : null;
};
const enabled = () => process.env.SURPRISE_ACCESS_CODE !== '';
const signature = (name, expires) => createHmac('sha256', config.sessionSecret)
  .update(JSON.stringify([name, codeDigest()?.toString('hex'), expires])).digest('hex');

function checkCode(guess) {
  if (typeof guess !== 'string' || guess.length > 100) return false;
  const expected = codeDigest();
  return expected !== null && timingSafeEqual(digest(guess.trim()), expected);
}

function cookie(req, name, lifetime = 0) {
  const expires = String(Date.now() + lifetime);
  const secure = req.headers['x-forwarded-proto']?.split(',')[0].trim() === 'https' ? '; Secure' : '';
  const value = lifetime ? `${expires}.${signature(name, expires)}` : '';
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${lifetime / 1000}${secure}`;
}

function grant(req, res) {
  res.setHeader('Set-Cookie', [cookie(req, COOKIE, ACCESS_MS), cookie(req, REVEAL_COOKIE, REVEAL_MS)]);
}

function hasValidCookie(req, name) {
  if (!enabled()) return false;
  const stored = (req.headers.cookie || '').split(';').map(part => part.trim())
    .find(part => part.startsWith(name + '='));
  const [expires, signed, extra] = (stored?.slice(name.length + 1) || '').split('.');
  if (!/^\d{13}$/.test(expires) || Date.now() >= Number(expires) || extra !== undefined || !/^[a-f0-9]{64}$/.test(signed || '')) return false;
  return timingSafeEqual(Buffer.from(signed, 'hex'), Buffer.from(signature(name, expires), 'hex'));
}

const hasAccess = req => hasValidCookie(req, COOKIE);

function openPage(req, res) {
  if (hasAccess(req) && hasValidCookie(req, REVEAL_COOKIE)) {
    res.setHeader('Set-Cookie', cookie(req, REVEAL_COOKIE));
    return serve(res, null, true);
  }
  res.setHeader('Set-Cookie', [cookie(req, COOKIE), cookie(req, REVEAL_COOKIE)]);
  return gate(res);
}

function sendPrivate(res, type, content) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Type', type);
  res.end(content);
}

const PROFILE_ID = 'shaiba-portrait';
const MAX_PORTRAIT_BYTES = 1024 * 1024;

async function savePortrait(value, photoId = 'portrait') {
  if (photoId !== 'portrait' && !slideIds.includes(photoId)) throw new HttpError(400, 'Choose a slideshow photo slot.');
  const match = typeof value === 'string' && /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match || match[1].length > 4 * Math.ceil(MAX_PORTRAIT_BYTES / 3)) {
    throw new HttpError(400, 'Choose a JPG photo of 1 MB or less.');
  }
  const bytes = Buffer.from(match[1], 'base64');
  if (bytes.length < 4 || bytes.length > MAX_PORTRAIT_BYTES
      || bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255
      || bytes.at(-2) !== 255 || bytes.at(-1) !== 217) {
    throw new HttpError(400, 'The photo must be a valid JPG of 1 MB or less.');
  }
  await (await collection('surprise_media')).updateOne(
    { _id: photoId === 'portrait' ? PROFILE_ID : photoId }, { $set: { jpeg: bytes.toString('base64') } }, { upsert: true }
  );
}

async function serve(res, photoId, shared = false) {
  if (photoId === 'slideshow') {
    const media = await collection('surprise_media');
    const entries = await media.find({ _id: { $in: [PROFILE_ID, ...slideIds] } }, { projection: { _id: 1 } }).toArray();
    const saved = new Set(entries.map(entry => entry._id));
    const ids = [PROFILE_ID, ...slideIds].filter(id => saved.has(id)).map(id => id === PROFILE_ID ? 'portrait' : id);
    if (!slideIds.some(id => saved.has(id))) {
      ids.push('cake', 'flowers', 'photo', 'candles', 'vows');
    }
    return sendPrivate(res, 'application/json; charset=utf-8', JSON.stringify(ids));
  }
  if (photoId === 'portrait' || slideIds.includes(photoId)) {
    const photo = await (await collection('surprise_media')).findOne({ _id: photoId === 'portrait' ? PROFILE_ID : photoId });
    if (!photo) throw new HttpError(404, 'The surprise portrait has not been added yet.');
    return sendPrivate(res, 'image/jpeg', Buffer.from(photo.jpeg, 'base64'));
  }
  const photo = photos.get(photoId);
  const file = path.join(__dirname, 'surprise', photo || 'preview.html');
  if (photo) return sendPrivate(res, 'image/jpeg', readFileSync(file));
  const html = readFileSync(file, 'utf8');
  const fragment = name => readFileSync(path.join(__dirname, 'surprise', name), 'utf8');
  const revealStart = '<div class="name-reveal" id="name-reveal" hidden>';
  const revealEnd = '        </div>\n      </div>\n      <button type="button" id="skip"';
  const enhanced = html
    .replace('</style>', () => fragment('portrait.css') + '</style>')
    .replace(revealStart, () => revealStart + fragment('portrait-figure.html') + '<div>')
    .replace(revealEnd, '</div>\n' + revealEnd)
    .replace('</script>', () => fragment('portrait.js') + '</script>');
  const withControls = shared ? enhanced : enhanced.replace(
    '<a href="/admin">Back to owner admin</a>',
    () => fragment('portrait-form.html') + '<a href="/admin">Back to owner admin</a>'
  );
  const page = shared ? withControls.replace(/<header class="owner">.*?<\/header>/s, '')
    .replaceAll('/api/admin/surprise/', '/api/surprise/') : withControls;
  return sendPrivate(res, 'text/html; charset=utf-8', page);
}

function gate(res) {
  sendPrivate(res, 'text/html; charset=utf-8', readFileSync(path.join(__dirname, 'surprise', 'gate.html')));
}

module.exports = { photos, enabled, checkCode, grant, hasAccess, openPage, serve, savePortrait };
