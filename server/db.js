'use strict';

const { MongoClient } = require('mongodb');
const { HttpError } = require('./errors');

/** Reads the first environment variable that is set. Both the ASP.NET style (Mongo__X) and simple names work. */
const env = (...names) => {
  for (const name of names) if (process.env[name]) return process.env[name];
  return undefined;
};

const config = {
  get mongoUri() { return env('MONGODB_URI', 'Mongo__ConnectionString', 'MONGO_URI'); },
  get mongoDatabase() { return env('MONGODB_DB', 'Mongo__Database') || 'crickSha'; },
  get adminUsername() { return env('ADMIN_USERNAME', 'Admin__Username'); },
  get adminPassword() { return env('ADMIN_PASSWORD', 'Admin__Password'); },
  get whatsapp() { return (env('ADMIN_WHATSAPP', 'Admin__WhatsApp') || '').replace(/\D/g, ''); },
  /** Key that signs the sign-in cookie. SESSION_SECRET is best; otherwise it is derived from the other secrets. */
  get sessionSecret() {
    const explicit = env('SESSION_SECRET');
    if (explicit) return explicit;
    return require('crypto').createHash('sha256')
      .update(`cricksha|${config.adminPassword || ''}|${config.mongoUri || ''}`).digest('hex');
  }
};

/**
 * One shared database connection per warm serverless instance. The promise is cached on globalThis so
 * repeated invocations reuse it instead of reconnecting.
 */
function getDb() {
  if (!globalThis.__crickDb) {
    const uri = config.mongoUri;
    if (!uri) {
      return Promise.reject(new HttpError(503,
        'The database is not set up. Add the MONGODB_URI setting on the server.'));
    }
    const client = new MongoClient(uri, { maxPoolSize: 5, serverSelectionTimeoutMS: 8000, connectTimeoutMS: 8000 });
    globalThis.__crickDb = client.connect().then(async (connected) => {
      const db = connected.db(config.mongoDatabase);
      // Housekeeping indexes. Failing here must never stop the app.
      await Promise.allSettled([
        db.collection('ratelimits').createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 }),
        db.collection('accounts').createIndex({ username: 1 }, { unique: true })
      ]);
      return db;
    }).catch((error) => {
      globalThis.__crickDb = null;
      throw error;
    });
  }
  return globalThis.__crickDb;
}

const collection = async (name) => (await getDb()).collection(name);

module.exports = { config, getDb, collection };
