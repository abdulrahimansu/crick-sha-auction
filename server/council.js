'use strict';

const { collection } = require('./db');
const { HttpError } = require('./errors');

const PAGE_SIZE = 40;
const PHOTO_LIMIT = 360000;
const fields = ['name', 'unit', 'sector', 'zone', 'phone'];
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
  const entry = { _id: id, ...details, jpeg: photo.toString('base64'), registeredAt: new Date() };
  try {
    await delegates.insertOne(entry);
  } catch (error) {
    if (error?.code !== 11000) throw error;
    const saved = await delegates.findOne({ _id: id });
    if (!saved || fields.some(field => saved[field] !== entry[field]) || saved.jpeg !== entry.jpeg) {
      throw new HttpError(409, 'This registration was already saved. Reload the form to register another delegate.');
    }
  }
  return { saved: true };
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

module.exports = { register, list, photo };
