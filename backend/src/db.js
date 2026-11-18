import { MongoClient } from 'mongodb';

/** Opens a connection and makes sure the indexes exist. */
export async function openDb(cfg) {
  const client = new MongoClient(cfg.mongoUri, { maxPoolSize: 5, serverSelectionTimeoutMS: 8000, appName: 'kharcha-api' });
  await client.connect();
  const db = client.db(cfg.dbName);
  const users = db.collection('users'), docs = db.collection('docs');
  await Promise.all([
    users.createIndex({ username: 1 }, { unique: true }),
    docs.createIndex({ u: 1, k: 1 }, { unique: true }),
    docs.createIndex({ u: 1, rev: 1 })
  ]);
  return { client, db, users, docs, close: () => client.close() };
}

/** Serverless hosts reuse the process between requests, so keep one connection. */
let shared;
export function sharedDb(cfg) {
  if (!shared) shared = openDb(cfg).catch(e => { shared = undefined; throw e; });
  return shared;
}
