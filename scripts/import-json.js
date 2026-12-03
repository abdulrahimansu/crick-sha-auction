'use strict';

// One-time import of the old file storage (App_Data) into MongoDB:
//   <id>.json  -> auctions collection
//   accounts.json -> users collection (role "customer")
//   admin-audit.log -> audit collection
// Documents already in MongoDB are never overwritten, so running it again is harmless.
//
//   MONGODB_URI="mongodb+srv://..." node scripts/import-json.js [path-to-App_Data]

const fs = require('fs');
const path = require('path');
const { getDb } = require('../server/db');

const folder = path.resolve(process.argv[2] || path.join(__dirname, '..', 'App_Data'));

async function insertIfMissing(collection, doc) {
  try {
    await collection.insertOne(doc);
    return true;
  } catch (error) {
    if (error.code === 11000) return false;
    throw error;
  }
}

(async () => {
  if (!fs.existsSync(folder)) throw new Error(`Import folder not found: ${folder}`);
  const db = await getDb();
  const counts = { auctions: 0, users: 0, audit: 0, skipped: 0 };

  for (const file of fs.readdirSync(folder)) {
    if (!/^[0-9a-f]{32}\.json$/.test(file)) continue; // auctions only (accounts.json is handled below)
    const id = file.slice(0, -5);
    const doc = JSON.parse(fs.readFileSync(path.join(folder, file), 'utf8'));
    delete doc._id;
    (await insertIfMissing(db.collection('auctions'), { _id: id, ...doc })) ? counts.auctions++ : counts.skipped++;
  }

  const accountsFile = path.join(folder, 'accounts.json');
  if (fs.existsSync(accountsFile)) {
    for (const account of JSON.parse(fs.readFileSync(accountsFile, 'utf8')) || []) {
      const doc = { _id: account.id, role: 'customer', ...account, username: String(account.username).toLowerCase() };
      (await insertIfMissing(db.collection('users'), doc)) ? counts.users++ : counts.skipped++;
    }
  }

  const auditFile = path.join(folder, 'admin-audit.log');
  if (fs.existsSync(auditFile)) {
    const audit = db.collection('audit');
    for (const line of fs.readFileSync(auditFile, 'utf8').split(/\r?\n/)) {
      // Lines look like: "2026-12-03 10:00:00Z  owner  signed in  127.0.0.1"
      const [at, actor, action, ...target] = line.split('  ');
      if (!at || !actor || !action || target.length === 0) continue;
      const entry = { at: at.replace(/Z$/, ''), actor, action, target: target.join('  ') };
      if (await audit.findOne(entry, { projection: { _id: 1 } })) { counts.skipped++; continue; }
      await audit.insertOne(entry);
      counts.audit++;
    }
  }

  console.log(`Import from ${folder}: ${counts.auctions} auctions, ${counts.users} users, ${counts.audit} audit lines added; ${counts.skipped} already present.`);
  process.exit(0);
})().catch((error) => {
  console.error('Import failed:', error.message);
  process.exit(1);
});
