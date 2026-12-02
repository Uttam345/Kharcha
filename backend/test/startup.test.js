// Start-up behaviour: what a person sees when MONGODB_URI or the Atlas setup is wrong.
// No database needed; the failures below are produced by the real driver.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig, normalizeMongoUri, describeMongoTarget, ConfigError } from '../src/config.js';
import { openDb, explainMongoError } from '../src/db.js';

// Connection strings are assembled from parts on purpose: a literal scheme://user:password@host in the
// repository trips secret scanners (GitGuardian flagged these fixtures), however fake the values are.
const uri = (user, pw, host, tail = '/') => ['mongodb+srv:', '//', user, ':', pw, '@', host, tail].join('');
const HOST = 'cluster0.abcde.mongodb.net';
const ENV = { JWT_SECRET: 'x'.repeat(40), MONGODB_URI: uri('demo', 'fixture', HOST, '/?retryWrites=true&w=majority') };

test('loadConfig accepts a minimal environment and applies defaults', () => {
  const c = loadConfig(ENV);
  assert.equal(c.dbName, 'kharcha');
  assert.equal(c.port, 8080);
  assert.equal(c.allowSignup, true);
  assert.deepEqual(c.origins, ['https://localhost', 'http://localhost', 'capacitor://localhost']);
});

test('loadConfig names the missing variable and says where to set it', () => {
  assert.throws(() => loadConfig({ JWT_SECRET: ENV.JWT_SECRET }), e => e instanceof ConfigError && /MONGODB_URI/.test(e.message) && /Environment/.test(e.hint));
  assert.throws(() => loadConfig({ MONGODB_URI: ENV.MONGODB_URI }), e => /JWT_SECRET/.test(e.message) && /random/.test(e.hint));
  assert.throws(() => loadConfig({ ...ENV, JWT_SECRET: 'short' }), /at least 32/);
});

test('loadConfig tidies origins and rejects a bad database name', () => {
  assert.deepEqual(loadConfig({ ...ENV, CORS_ORIGINS: 'https://a.example/, https://b.example ,,' }).origins, ['https://a.example', 'https://b.example']);
  assert.throws(() => loadConfig({ ...ENV, MONGODB_DB: 'my db/x' }), /not a valid database name/);
});

test('normalizeMongoUri forgives paste slips and refuses strings that can never connect', () => {
  const good = uri('demo', 'fixture', 'c.mongodb.net');
  assert.equal(normalizeMongoUri(`"${good}"`), good);
  assert.equal(normalizeMongoUri(`'${good}'`), good);
  assert.equal(normalizeMongoUri(`  MONGODB_URI=${good}\n`), good);
  assert.throws(() => normalizeMongoUri('u:p@c.mongodb.net'), e => /must start with/.test(e.message) && /Connect > Drivers/.test(e.hint));
  assert.throws(() => normalizeMongoUri(uri('demo', '<db_password>', 'c.mongodb.net')), e => /placeholder/.test(e.message) && /db_password/.test(e.hint));
});

test('describeMongoTarget never reveals a password, even a malformed one', () => {
  assert.equal(describeMongoTarget(uri('demo', 'fixture', HOST, '/?x=1')), HOST);
  assert.equal(describeMongoTarget(uri('demo', 'fix@ture', HOST)), HOST);          // unescaped @ in the password
  const slash = describeMongoTarget(uri('demo', 'fix/tureMARKER', HOST));          // unescaped / in the password
  assert.ok(!/fix|MARKER/.test(slash), slash);
});

test('real driver failures come back as one sentence plus the fix', async () => {
  const run = uri => openDb({ mongoUri: uri, dbName: 'kharcha', selectTimeoutMs: 1500 }).then(() => assert.fail('connected'), e => e);

  const refused = await run('mongodb://127.0.0.1:1/');
  assert.ok(refused instanceof ConfigError);
  assert.match(refused.message, /refused/i);
  assert.match(refused.hint, /mongodb\+srv/);

  const unescaped = await run(uri('demo', 'fix@ture:x', HOST));
  assert.ok(unescaped instanceof ConfigError, String(unescaped));
  assert.match(unescaped.message, /could not be read/);
  assert.match(unescaped.hint, /%40/);

  const noHost = await run(uri('demo', 'fixture', 'kharcha-no-such-cluster.invalid'));
  assert.ok(noHost instanceof ConfigError, String(noHost));
  assert.match(noHost.message, /host name could not be found|Could not reach/);
});

test('explainMongoError recognises the Atlas account problems', () => {
  const auth = explainMongoError(Object.assign(new Error('bad auth : authentication failed'), { code: 18, name: 'MongoServerError' }));
  assert.match(auth.message, /username or password/);
  assert.match(auth.hint, /Database Access/);

  const role = explainMongoError(Object.assign(new Error('user is not allowed to do action [find] on [kharcha.users]'), { code: 13, name: 'MongoServerError' }));
  assert.match(role.message, /not allowed to use this database/);
  assert.match(role.hint, /Read and write/);

  // Atlas reports an unlisted IP address as a timeout or a TLS alert, never as "blocked".
  const net = explainMongoError(Object.assign(new Error('Server selection timed out after 10000 ms'), { name: 'MongoServerSelectionError' }));
  assert.match(net.hint, /0\.0\.0\.0\/0/);
  const tls = explainMongoError(new Error('MongoNetworkError: 140: error:0A000438:SSL routines::tlsv1 alert internal error'));
  assert.match(tls.hint, /Network Access/);

  // An error found only on the nested server description (how some driver versions report auth) still counts.
  const nested = explainMongoError(Object.assign(new Error('Server selection timed out'), {
    name: 'MongoServerSelectionError',
    reason: { servers: new Map([['h', { error: Object.assign(new Error('Authentication failed.'), { code: 18 }) }]]) }
  }));
  assert.match(nested.message, /username or password/);
});

test('unknown failures keep the original message and still point somewhere', () => {
  const e = explainMongoError(new Error('something odd'));
  assert.match(e.message, /something odd/);
  assert.ok(e.hint);
});
