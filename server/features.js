'use strict';

const { collection } = require('./db');
const { HttpError, forbidden, notFound } = require('./errors');

const labels = {
  auction: 'Auction',
  scorecard: 'Score Card',
  youtube: 'YouTube Score',
  registration: 'Player Registration'
};

function featuresOf(account) {
  return Object.fromEntries(Object.keys(labels).map(key => [key, account?.features?.[key] ?? true]));
}

function validateFeatures(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !Object.hasOwn(labels, key)) ||
      Object.keys(labels).some(key => typeof value[key] !== 'boolean')) {
    throw new HttpError(400, 'Select the features for this organisation.');
  }
  return featuresOf({ features: value });
}

function requireFeature(features, key) {
  if (!features[key]) throw forbidden(labels[key] + ' is disabled for this organisation.');
}

async function roomAccess(id) {
  if (!/^[a-f0-9]{32}$/.test(id)) throw notFound('This room does not exist.');
  const room = await (await collection('auctions')).findOne({ _id: id }, { projection: { accountId: 1, kind: 1, 'settings.presenter': 1 } });
  if (!room) throw notFound('This room does not exist.');
  const account = room.accountId
    ? await (await collection('users')).findOne({ _id: room.accountId }, { projection: { features: 1 } })
    : null;
  return { kind: room.kind, features: featuresOf(account), conductedBy: room.settings?.presenter ?? '' };
}

const signature = features => Object.keys(labels).map(key => Number(features[key])).join('');

module.exports = { featuresOf, validateFeatures, requireFeature, roomAccess, signature };
