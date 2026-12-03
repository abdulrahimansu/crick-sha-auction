'use strict';

// People who can sign in, stored in the MongoDB "users" collection: the owner (role "owner") and the customer
// accounts the owner issues (role "customer"). Passwords are stored as salted PBKDF2 hashes in the
// "v1.iterations.salt.hash" format.

const crypto = require('crypto');
const { promisify } = require('util');
const { collection, config } = require('./db');
const { need, notFound, HttpError } = require('./errors');
const auctions = require('./auctions');

const pbkdf2 = promisify(crypto.pbkdf2);
const ITERATIONS = 120_000;
const ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789';
let dummyHash;

const guid = () => crypto.randomUUID().replace(/-/g, '');
const accounts = () => collection('users');
/** Matches customers only (documents written before roles existed have no role at all). */
const CUSTOMER = { role: { $ne: 'owner' } };

async function hash(password) {
  const salt = crypto.randomBytes(16);
  const derived = await pbkdf2(password, salt, ITERATIONS, 32, 'sha256');
  return `v1.${ITERATIONS}.${salt.toString('base64')}.${derived.toString('base64')}`;
}

async function verify(stored, password) {
  const parts = String(stored).split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return false;
  const iterations = Number.parseInt(parts[1], 10);
  if (!Number.isInteger(iterations) || iterations < 1) return false;
  const expected = Buffer.from(parts[3], 'base64');
  const actual = await pbkdf2(password, Buffer.from(parts[2], 'base64'), iterations, expected.length, 'sha256');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

const newPassword = () => Array.from({ length: 10 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
const strip = (doc) => { if (!doc) return null; const { _id, ...account } = doc; return account; };
const toDoc = (account) => ({ _id: account.id, ...account });

async function find(id) {
  const doc = await (await accounts()).findOne({ _id: String(id), ...CUSTOMER });
  if (!doc) throw notFound('Account not found.');
  return strip(doc);
}

// ---- Customer sign-in -----------------------------------------------------------------------------

/** Returns the account when the credentials are right, otherwise null. */
async function authenticate(username, password) {
  const account = strip(await (await accounts()).findOne({ username: String(username).toLowerCase(), ...CUSTOMER }));
  dummyHash ||= await hash('not-a-real-password');
  const valid = await verify(account?.passwordHash ?? dummyHash, password);
  return valid ? account : null;
}

async function get(id) {
  return strip(await (await accounts()).findOne({ _id: String(id), ...CUSTOMER }));
}

// ---- Owner sign-in --------------------------------------------------------------------------------

const sha = (value) => crypto.createHash('sha256').update(String(value ?? '')).digest();
const same = (expected, actual) => crypto.timingSafeEqual(sha(expected), sha(actual));

/**
 * Checks the owner's credentials and keeps the owner as a user document (role "owner") in MongoDB.
 * When ADMIN_USERNAME and ADMIN_PASSWORD are set they are the source of truth, so changing the password on the
 * server takes effect immediately and the stored hash is refreshed on the next sign-in. Without them, the owner
 * stored in the database signs in. Returns true when the credentials are right.
 */
async function authenticateOwner(username, password) {
  const login = String(username ?? '').trim().toLowerCase();
  const users = await accounts();
  const envUser = (config.adminUsername || '').trim().toLowerCase();
  const envPassword = config.adminPassword;

  if (envUser && envPassword) {
    const valid = same(envUser, login) & same(envPassword, password);
    if (!valid) return false;
    const stored = await users.findOne({ _id: 'owner', role: 'owner' });
    if (!stored || stored.username !== login || !(await verify(stored.passwordHash, password))) {
      try {
        await users.updateOne({ _id: 'owner' }, {
          $set: { role: 'owner', username: login, passwordHash: await hash(password), updatedAt: new Date().toISOString() },
          $setOnInsert: { displayName: 'Owner', createdAt: new Date().toISOString() }
        }, { upsert: true });
      } catch (error) {
        if (error.code === 11000) throw new HttpError(409, 'The owner username clashes with a customer account. Choose a different ADMIN_USERNAME.');
        throw error;
      }
    }
    return true;
  }

  const stored = await users.findOne({ role: 'owner', username: login });
  dummyHash ||= await hash('not-a-real-password');
  const valid = await verify(stored?.passwordHash ?? dummyHash, String(password ?? ''));
  return valid && !!stored;
}

/** True when some owner sign-in is available (server settings or a stored owner). */
async function ownerConfigured() {
  if (config.adminUsername && config.adminPassword) return true;
  return !!(await (await accounts()).findOne({ role: 'owner' }, { projection: { _id: 1 } }));
}

/** Creates the customer's one-and-only auction, if their account still has one available. */
async function startAuction(accountId) {
  const account = await get(accountId);
  if (!account) throw notFound('This account no longer exists.');
  need(!account.disabled, 'This account is disabled. Please contact admin.');
  need(account.credits > 0, 'Your account has no auction available. Please contact admin to renew.');
  // Reserve the auction first so a double click cannot create two.
  const reserved = await (await accounts()).findOneAndUpdate(
    { _id: account.id, credits: { $gt: 0 }, disabled: { $ne: true } },
    { $inc: { credits: -1 } }, { returnDocument: 'after' });
  need(!!reserved, 'Your account has no auction available. Please contact admin to renew.');
  let created;
  try {
    created = await auctions.create(false, account.id, account.validityDays);
  } catch (error) {
    await (await accounts()).updateOne({ _id: account.id }, { $inc: { credits: 1 } });
    throw error;
  }
  await (await accounts()).updateOne({ _id: account.id }, { $push: { auctions: created.id } });
  await audit(account.username, 'created auction', created.id);
  return created;
}

// ---- Owner (admin) operations ---------------------------------------------------------------------

async function listForAdmin() {
  const list = (await (await accounts()).find(CUSTOMER).sort({ createdAt: -1 }).toArray()).map(strip);
  const everything = await auctions.summaries([...new Set(list.flatMap((account) => account.auctions || []))]);
  const byId = new Map(everything.map((item) => [item.id, item]));
  return list.map((account) => describe(account, (account.auctions || []).map((id) => byId.get(id)).filter(Boolean)));
}

async function create(displayName, phone, username, validityDays, credits) {
  const name = text(displayName).trim();
  need(name.length > 0 && name.length <= 80, 'Enter the customer name (up to 80 characters).');
  const contact = text(phone).trim();
  need(contact.length <= 30, 'The phone number is too long.');
  const col = await accounts();
  let login = text(username).trim().toLowerCase();
  if (login.length === 0) {
    do login = 'cust' + crypto.randomInt(10000, 100000);
    while (await col.findOne({ username: login }));
  }
  need(/^[a-z0-9._-]{3,30}$/.test(login), 'Username must be 3–30 letters, numbers, dots, dashes or underscores.');
  need(!(await col.findOne({ username: login })), 'That username is already taken.');
  const days = validityDays ?? 3;
  const allowed = credits ?? 1;
  need(Number.isInteger(days) && days >= 1 && days <= 60, 'The auction window must be between 1 and 60 days.');
  need(Number.isInteger(allowed) && allowed >= 1 && allowed <= 20, 'Allowed auctions must be between 1 and 20.');
  const password = newPassword();
  const account = {
    id: guid(), role: 'customer', username: login, displayName: name, phone: contact, passwordHash: await hash(password),
    disabled: false, credits: allowed, validityDays: days, auctions: [], createdAt: new Date().toISOString()
  };
  try {
    await col.insertOne(toDoc(account));
  } catch (error) {
    if (error.code === 11000) need(false, 'That username is already taken.');
    throw error;
  }
  await audit('owner', 'created account', account.username);
  return { account: await describeOne(account), password };
}

/** Approve a renewal: gives the account another auction (and optionally a new window). */
async function renew(id, validityDays) {
  const account = await find(id);
  const set = {};
  if (validityDays !== null && validityDays !== undefined) {
    need(Number.isInteger(validityDays) && validityDays >= 1 && validityDays <= 60, 'The auction window must be between 1 and 60 days.');
    set.validityDays = validityDays;
  }
  need(account.credits < 20, 'This account already has the maximum number of auctions available.');
  await (await accounts()).updateOne({ _id: account.id }, { $inc: { credits: 1 }, ...(Object.keys(set).length ? { $set: set } : {}) });
  await audit('owner', 'renewed account (+1 auction)', account.username);
  return describeOne(await find(id));
}

async function setDisabled(id, disabled) {
  const account = await find(id);
  await (await accounts()).updateOne({ _id: account.id }, { $set: { disabled: !!disabled } });
  await audit('owner', disabled ? 'disabled account' : 'enabled account', account.username);
  return describeOne(await find(id));
}

async function resetPassword(id) {
  const account = await find(id);
  const password = newPassword();
  await (await accounts()).updateOne({ _id: account.id }, { $set: { passwordHash: await hash(password) } });
  await audit('owner', 'reset password', account.username);
  return { account: await describeOne(await find(id)), password };
}

async function remove(id) {
  const account = await find(id);
  need((account.auctions || []).length === 0,
    'Accounts that have created an auction are kept for the record. Disable the account instead.');
  await (await accounts()).deleteOne({ _id: account.id });
  await audit('owner', 'deleted account', account.username);
}

/** Reopens a finished or timed-out auction. A lapsed time window is extended by the owning account's window. */
async function reopenAuction(auctionId, days) {
  const room = await auctions.loadRoom(auctionId);
  let window = days;
  if ((window === null || window === undefined) && room.accountId) window = (await get(room.accountId))?.validityDays;
  const reopened = await auctions.reopen(auctionId, window);
  await audit('owner', 'reopened auction', reopened.name ? `${reopened.name} (${auctionId})` : auctionId);
  return { reopened: true, id: reopened.id, expiresAt: reopened.expiresAt };
}

// ---- Audit log ------------------------------------------------------------------------------------

/** The most recent audit lines, newest first. */
async function recentAudit(count) {
  const lines = await (await collection('audit')).find({}).sort({ _id: -1 }).limit(count).toArray();
  return lines.map((line) => `${line.at}Z  ${line.actor}  ${line.action}  ${line.target}`);
}

async function audit(actor, action, target) {
  const clean = (value) => String(value).replace(/\r\n|\r|\n/g, ' ');
  const at = new Date().toISOString().slice(0, 19).replace('T', ' ');
  await (await collection('audit')).insertOne({ at, actor: clean(actor), action: clean(action), target: clean(target) });
}

// ---- Views ----------------------------------------------------------------------------------------

const text = (value) => (value === null || value === undefined ? '' : String(value));

function statusOf(account, summaries) {
  if (account.disabled) return 'Disabled';
  if (account.credits > 0) return 'Ready';
  return summaries.some((item) => !item.locked) ? 'In progress' : 'Expired';
}

/** Account details for the customer dashboard and the admin list (includes host tokens for the account's own auctions). */
function describe(account, summaries) {
  return {
    id: account.id, username: account.username, displayName: account.displayName, phone: account.phone,
    credits: account.credits, validityDays: account.validityDays, disabled: !!account.disabled, createdAt: account.createdAt,
    status: statusOf(account, summaries),
    canCreate: !account.disabled && account.credits > 0,
    auctions: summaries
  };
}

async function describeOne(account) {
  return describe(account, await auctions.summaries(account.auctions || []));
}

module.exports = {
  authenticate, authenticateOwner, ownerConfigured, get, startAuction, listForAdmin, create, renew, setDisabled, resetPassword, remove,
  reopenAuction,
  recentAudit, audit, describeOne
};
