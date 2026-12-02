import { MongoClient } from 'mongodb';
import { ConfigError } from './config.js';

/** Every error message the driver gave us for one failed connection, root cause included. */
function evidence(err) {
  const out = [];
  const seen = new Set();
  const add = e => {
    if (!e || seen.has(e)) return;
    seen.add(e);
    out.push({ code: e.code ?? e.codeName, text: `${e.name || ''} ${e.message || ''} ${e.code || ''}` });
    add(e.cause);
    add(e.errorResponse);
    const servers = e.reason?.servers;
    if (servers?.values) for (const s of servers.values()) add(s.error);
  };
  add(err);
  return out;
}

/**
 * Turns a driver failure into one sentence plus the fix. Atlas problems are almost always one of
 * five things (typo'd string, password characters, wrong user, role, network allowlist), and the
 * raw driver text rarely says which.
 */
export function explainMongoError(err) {
  const ev = evidence(err);
  const text = ev.map(e => e.text).join(' | ');
  const code = c => ev.some(e => e.code === c);
  const has = re => re.test(text);
  let message, hint;
  if (has(/MongoParseError|unescaped characters|Invalid (scheme|connection string)|Invalid URL/i)) {
    message = 'The MongoDB connection string could not be read.';
    hint = 'If the password has any of  @ : / ? # [ ] %  encode it (@ becomes %40, # becomes %23) or give the database user a simpler password. Then copy the string again from Atlas > Connect > Drivers.';
  } else if (code(18) || code('AuthenticationFailed') || has(/bad auth|authentication failed/i)) {
    message = 'MongoDB rejected the username or password.';
    hint = 'Use the database user from Atlas > Database Access (not your Atlas login) and its password. Encode special characters in the password, or reset it to letters and digits.';
  } else if (code(13) || code('Unauthorized') || has(/not authorized|requires authentication|\(Unauthorized\)/i)) {
    message = 'The database user is not allowed to use this database.';
    hint = 'Atlas > Database Access > Edit the user > Built-in role "Read and write to any database" (or readWrite on the database in MONGODB_DB).';
  } else if (has(/ENOTFOUND|EAI_AGAIN|querySrv|getaddrinfo|ESERVFAIL|ENODATA/i)) {
    message = 'The MongoDB host name could not be found.';
    hint = 'Check the cluster address in MONGODB_URI (Atlas > Connect > Drivers). A typo, or a cluster that was deleted or paused, looks exactly like this.';
  } else if (has(/ECONNREFUSED/i)) {
    message = 'MongoDB refused the connection.';
    hint = 'Nothing is listening at that address and port. Check the host in MONGODB_URI. For Atlas use the mongodb+srv:// string from Connect > Drivers, not localhost.';
  } else if (has(/MongoServerSelectionError|MongoNetworkTimeoutError|ETIMEDOUT|ECONNRESET|timed out|ReplicaSetNoPrimary|ssl3_read_bytes|tlsv1 alert|SSL routines/i)) {
    message = 'Could not reach MongoDB in time.';
    hint = 'Atlas > Network Access must allow this server. Render has no fixed IP address, so add 0.0.0.0/0 ("Allow access from anywhere"). Wait a minute after saving, and check the cluster is not paused.';
  } else {
    message = `MongoDB connection failed: ${err?.message || err}`;
    hint = 'Check MONGODB_URI and Atlas > Network Access.';
  }
  const e = new ConfigError(message, hint);
  e.cause = err;
  return e;
}

/** Opens a connection and makes sure the indexes exist. Rejects with a ConfigError that says what to fix. */
export async function openDb(cfg) {
  let client;
  try {
    // The constructor parses the string and throws straight away on a malformed one.
    client = new MongoClient(cfg.mongoUri, {
      maxPoolSize: 5,
      serverSelectionTimeoutMS: cfg.selectTimeoutMs ?? 10000,
      appName: 'kharcha-api'
    });
    await client.connect();
    const db = client.db(cfg.dbName);
    const users = db.collection('users'), docs = db.collection('docs');
    await Promise.all([
      users.createIndex({ username: 1 }, { unique: true }),
      docs.createIndex({ u: 1, k: 1 }, { unique: true }),
      docs.createIndex({ u: 1, rev: 1 })
    ]);
    return { client, db, users, docs, close: () => client.close() };
  } catch (e) {
    await client?.close().catch(() => {});
    throw explainMongoError(e);
  }
}

/** Serverless hosts reuse the process between requests, so keep one connection. */
let shared;
export function sharedDb(cfg) {
  if (!shared) shared = openDb(cfg).catch(e => { shared = undefined; throw e; });
  return shared;
}
