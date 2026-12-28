'use strict';

// Creates the database layout: collections ("tables") and their indexes. Safe to run any number of times.
//
//   users       Everyone who can sign in. Documents have role "owner" or "customer" (customers are the
//               accounts the owner issues). _id is the user's id, username is unique and lowercase.
//   auctions    One document per auction (teams, players, bids, registrations).
//   matches     One document per score board match (teams, innings, ball-by-ball events), linked by roomId.
//   audit       Owner and customer activity log.
//   ratelimits  Sign-in throttling and registration limits (documents expire by themselves).

const COLLECTIONS = ['users', 'auctions', 'audit', 'ratelimits', 'matches', 'snackify_settings', 'snackify_orders', 'snackify_staff', 'snackify_product_photos', 'council_delegates', 'council_reception_settings'];

async function ensureSchema(db) {
  const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((item) => item.name));

  for (const name of COLLECTIONS) {
    if (existing.has(name)) continue;
    try { await db.createCollection(name); } catch (error) {
      if (error.code !== 48) throw error; // 48 = already exists (another instance created it first)
    }
  }

  await Promise.all([
    db.collection('users').createIndex({ username: 1 }, { unique: true }),
    db.collection('users').createIndex({ role: 1 }),
    db.collection('auctions').createIndex({ accountId: 1 }),
    db.collection('matches').createIndex({ roomId: 1 }),
    db.collection('ratelimits').createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 }),
    db.collection('snackify_orders').createIndex({ createdAt: -1 }),
    db.collection('snackify_orders').createIndex({ status: 1, createdAt: -1 }),
    db.collection('snackify_orders').createIndex({ unread: 1, createdAt: -1 }),
    db.collection('snackify_orders').createIndex({ paymentStatus: 1, createdAt: -1 }),
    db.collection('council_delegates').createIndex({ entryToken: 1 }, { unique: true, sparse: true })
  ]);

  if (existing.has('accounts')) await moveLegacyAccounts(db);
}

/**
 * Earlier versions kept customers in a collection called "accounts". Copy them into "users" (never overwriting)
 * and rename the old collection so this only happens once.
 */
async function moveLegacyAccounts(db) {
  const legacy = db.collection('accounts');
  const users = db.collection('users');
  const old = await legacy.find({}).toArray();
  for (const doc of old) {
    try {
      await users.updateOne({ _id: doc._id }, { $setOnInsert: { ...doc, role: doc.role || 'customer' } }, { upsert: true });
    } catch (error) {
      if (error.code !== 11000) throw error; // same username already in users: keep the existing one
    }
  }
  try { await legacy.rename('accounts_legacy'); } catch (error) {
    if (error.code !== 48) throw error; // an earlier rename already happened
    await legacy.drop();
  }
}

module.exports = { ensureSchema, COLLECTIONS };
