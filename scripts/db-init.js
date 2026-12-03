'use strict';

// Creates the database, its collections and indexes in MongoDB (safe to run again).
//   MONGODB_URI="mongodb+srv://..." node scripts/db-init.js
// The app does the same automatically on first start, so this is only needed to prepare the database up front.

const { getDb, config } = require('../server/db');

(async () => {
  const db = await getDb();
  const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map((item) => item.name).sort();
  console.log(`Database "${config.mongoDatabase}" is ready. Collections: ${names.join(', ')}`);
  for (const name of ['users', 'auctions', 'audit', 'ratelimits']) {
    const indexes = (await db.collection(name).indexes()).map((index) => index.name);
    console.log(`  ${name}: ${await db.collection(name).countDocuments()} documents, indexes: ${indexes.join(', ')}`);
  }
  process.exit(0);
})().catch((error) => {
  console.error('Database setup failed:', error.message);
  process.exit(1);
});
