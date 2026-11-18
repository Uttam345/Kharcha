// Integration tests: real MongoDB driver against a real server (MONGODB_URI, default localhost).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { toNdjson } from '../src/export.js';

const cfg = {
  mongoUri: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017', dbName: 'kharcha_test_' + randomBytes(4).toString('hex'),
  jwtSecret: 'test-secret-test-secret-test-secret-123', port: 0, origins: ['https://localhost'], allowSignup: true, maxUsers: 3, tokenDays: 1
};
let dbh, server, base;
const call = async (method, path, body, token, headers = {}) => {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: r.status, json, headers: r.headers };
};
const tx = (id, d, amt = 100, extra = {}) => ({ id, d, kind: 'exp', cat: 'food', amt, note: '', ...extra });
const META = { me: { name: 'Uttam', takeHome: 50000 }, cats: [{ id: 'food', name: 'Food', type: 'need' }], goals: [], loans: [], cards: [], pols: [], assets: [], rules: { save: 0.2 } };

before(async () => {
  dbh = await openDb(cfg);
  const app = createApp({ getDb: () => dbh, cfg, limits: { auth: 1000, api: 100000 } });
  await new Promise(r => { server = app.listen(0, r); });
  base = 'http://127.0.0.1:' + server.address().port;
});
after(async () => { await new Promise(r => server.close(r)); await dbh.db.dropDatabase(); await dbh.close(); });

let A, B;
test('health, 404 and no-store', async () => {
  const h = await call('GET', '/api/health?deep=1');
  assert.equal(h.status, 200); assert.equal(h.json.ok, true);
  assert.equal(h.headers.get('cache-control'), 'no-store');
  assert.equal((await call('GET', '/api/nope')).status, 404);
});

test('register validates username and password, then creates the account', async () => {
  assert.equal((await call('POST', '/api/auth/register', { username: 'a', password: 'longenough1' })).status, 400);
  assert.equal((await call('POST', '/api/auth/register', { username: 'uttam', password: 'short' })).status, 400);
  assert.equal((await call('POST', '/api/auth/register', { username: { $ne: 1 }, password: 'longenough1' })).status, 400);
  const r = await call('POST', '/api/auth/register', { username: ' Uttam ', password: 'correct horse battery' });
  assert.equal(r.status, 201); assert.equal(r.json.user.username, 'uttam'); assert.ok(r.json.token);
  A = r.json.token;
  assert.equal((await call('POST', '/api/auth/register', { username: 'UTTAM', password: 'another password' })).status, 409);
  const stored = await dbh.users.findOne({ username: 'uttam' });
  assert.ok(stored.pass.startsWith('scrypt$') && !stored.pass.includes('correct horse'), 'password is stored hashed');
});

test('login: right password works, wrong one does not, and 5 failures lock the account', async () => {
  assert.equal((await call('POST', '/api/auth/login', { username: 'uttam', password: 'correct horse battery' })).status, 200);
  assert.equal((await call('POST', '/api/auth/login', { username: 'nobody', password: 'whatever123' })).status, 401);
  assert.equal((await call('POST', '/api/auth/register', { username: 'other', password: 'other password 1' })).status, 201);
  for (let i = 0; i < 5; i++) assert.equal((await call('POST', '/api/auth/login', { username: 'other', password: 'wrong password' + i })).status, 401);
  const locked = await call('POST', '/api/auth/login', { username: 'other', password: 'other password 1' });
  assert.equal(locked.status, 429); assert.equal(locked.json.error, 'locked');
  B = (await call('POST', '/api/auth/login', { username: 'uttam', password: 'correct horse battery' })).json.token;
});

test('endpoints need a valid token', async () => {
  assert.equal((await call('GET', '/api/sync')).status, 401);
  assert.equal((await call('GET', '/api/sync', undefined, 'not.a.token')).status, 401);
  const me = await call('GET', '/api/me', undefined, A); assert.equal(me.status, 200); assert.equal(me.json.username, 'uttam');
});

test('documents: create, read back, bump revisions, refuse stale writes', async () => {
  let r = await call('PUT', '/api/docs/meta', { data: META, base: 0 }, A); assert.equal(r.status, 200);
  const rev1 = r.json.rev;
  r = await call('PUT', '/api/docs/tx_2026-11', { data: { tx: [tx('a1', '2026-11-03', 250)] }, base: 0 }, A); assert.equal(r.status, 200);
  const rev2 = r.json.rev; assert.ok(rev2 > rev1);
  let s = await call('GET', '/api/sync?since=0', undefined, A);
  assert.equal(s.json.docs.length, 2); assert.equal(s.json.rev, rev2); assert.equal(s.json.more, false);
  s = await call('GET', '/api/sync?since=' + rev1, undefined, A);
  assert.deepEqual(s.json.docs.map(d => d.k), ['tx_2026-11']);
  // second device writes with the revision it saw
  r = await call('PUT', '/api/docs/tx_2026-11', { data: { tx: [tx('a1', '2026-11-03', 250), tx('a2', '2026-11-04', 90)] }, base: rev2 }, B); assert.equal(r.status, 200);
  // first device still thinks rev2: conflict carries the server copy
  r = await call('PUT', '/api/docs/tx_2026-11', { data: { tx: [tx('a1', '2026-11-03', 250), tx('a3', '2026-11-05', 10)] }, base: rev2 }, A);
  assert.equal(r.status, 409); assert.equal(r.json.doc.data.tx.length, 2); assert.ok(r.json.doc.rev > rev2);
  // creating a document that already exists
  assert.equal((await call('PUT', '/api/docs/meta', { data: META, base: 0 }, A)).status, 409);
});

test('documents: validation', async () => {
  const put = (k, data, base = 0) => call('PUT', '/api/docs/' + k, { data, base }, A);
  assert.equal((await put('tx_2026-13', { tx: [] })).status, 422, 'bad month key');
  assert.equal((await put('whatever', {})).status, 422, 'unknown key');
  assert.equal((await put('tx_2026-10', { tx: [tx('x', '2026-11-01')] })).status, 422, 'entry from another month');
  assert.equal((await put('tx_2026-10', { tx: [tx('x', '2026-10-01', 'lots')] })).status, 422, 'non-numeric amount');
  assert.equal((await put('tx_2026-10', { tx: [tx('x', '2026-10-01', 5, { '$set': 1 })] })).status, 422, 'operator-like key');
  assert.equal((await put('tx_2026-10', { tx: [tx('x.y', '2026-10-01')] })).status, 422, 'id with a dot');
  assert.equal((await put('meta', { goals: 'nope' })).status, 422, 'meta list must be an array');
  assert.equal((await call('PUT', '/api/docs/tx_2026-10', { data: { tx: [] }, base: -1 }, A)).status, 422, 'negative base');
  assert.equal((await call('PUT', '/api/docs/tx_2026-10', { base: 0 }, A)).status, 422, 'missing data');
  assert.equal((await call('POST', '/api/auth/login', '{bad json', undefined, { 'Content-Type': 'application/json' })).status, 400);
});

test('deleting a document leaves a tombstone other devices can pull', async () => {
  const before = (await call('GET', '/api/sync?since=0', undefined, A)).json;
  const cur = before.docs.find(d => d.k === 'tx_2026-11');
  const del = await call('PUT', '/api/docs/tx_2026-11', { data: null, base: cur.rev }, A); assert.equal(del.status, 200);
  const s = await call('GET', '/api/sync?since=' + cur.rev, undefined, B);
  const t = s.json.docs.find(d => d.k === 'tx_2026-11'); assert.equal(t.del, true); assert.equal(t.data, null);
  assert.equal((await call('GET', '/api/me', undefined, A)).json.docs, 1, 'tombstones are not counted');
});

test('users never see each other\'s data', async () => {
  const other = (await call('POST', '/api/auth/login', { username: 'other', password: 'other password 1' }));
  assert.equal(other.status, 429, 'still locked, as expected');
  await dbh.users.updateOne({ username: 'other' }, { $unset: { lockUntil: '' } });
  const T = (await call('POST', '/api/auth/login', { username: 'other', password: 'other password 1' })).json.token;
  assert.equal((await call('GET', '/api/sync?since=0', undefined, T)).json.docs.length, 0);
  assert.equal((await call('PUT', '/api/docs/meta', { data: { ...META, me: { name: 'Other' } }, base: 0 }, T)).status, 200, 'same key, own namespace');
  const mine = (await call('GET', '/api/sync?since=0', undefined, A)).json.docs.find(d => d.k === 'meta');
  assert.equal(mine.data.me.name, 'Uttam');
});

test('export as JSON and NDJSON, import replaces everything', async () => {
  await call('PUT', '/api/docs/tx_2026-10', { data: { tx: [tx('b1', '2026-10-02', 40), tx('b2', '2026-10-09', 60)] }, base: 0 }, A);
  const j = await call('GET', '/api/export', undefined, A);
  assert.equal(j.json.app, 'kharcha'); assert.equal(j.json.tx.length, 2); assert.equal(j.json.me.name, 'Uttam');
  const nd = await call('GET', '/api/export?format=ndjson', undefined, A);
  const lines = nd.json.trim().split('\n').map(l => JSON.parse(l));
  assert.equal(lines[0]._type, 'profile'); assert.equal(lines.filter(l => l._type === 'tx').length, 2); assert.equal(lines.filter(l => l._type === 'category').length, 1);
  const backup = { app: 'kharcha', exported: 'x', ...META, me: { name: 'Restored', takeHome: 1 }, tx: [tx('c1', '2026-09-01', 5), tx('c2', '2026-09-02', 6), tx('c3', '2026-08-31', 7)] };
  const imp = await call('POST', '/api/import', backup, A);
  assert.equal(imp.status, 200); assert.equal(imp.json.entries, 3);
  const after = (await call('GET', '/api/export', undefined, A)).json;
  assert.deepEqual(after.tx.map(t => t.id).sort(), ['c1', 'c2', 'c3']); assert.equal(after.me.name, 'Restored');
  const pulled = (await call('GET', '/api/sync?since=0', undefined, A)).json.docs;
  assert.ok(pulled.find(d => d.k === 'tx_2026-10').del, 'months missing from the backup are tombstoned');
  assert.equal((await call('POST', '/api/import', { hello: 1 }, A)).status, 400);
  assert.equal((await call('POST', '/api/import', { ...backup, tx: [tx('z', '2026-09-01', NaN)] }, A)).status, 422);
});

test('simultaneous writes from the same base: exactly one wins', async () => {
  const res = await Promise.all([1, 2, 3, 4, 5, 6].map(i => call('PUT', '/api/docs/tx_2025-05', { data: { tx: [tx('r' + i, '2025-05-0' + i, i)] }, base: 0 }, A)));
  const codes = res.map(r => r.status).sort();
  assert.deepEqual(codes, [200, 409, 409, 409, 409, 409]);
  const winner = res.find(r => r.status === 200).json.rev, loser = res.find(r => r.status === 409).json.doc;
  assert.equal(loser.rev, winner);
});

test('sync pages through large change sets', async () => {
  const keys = []; for (let y = 2000; y < 2018; y++) for (let m = 1; m <= 12; m++) keys.push(`tx_${y}-${String(m).padStart(2, '0')}`);
  for (const k of keys) assert.equal((await call('PUT', '/api/docs/' + k, { data: { tx: [tx('p' + k.slice(3, 5) + k.slice(6), k.slice(3) + '-01', 1)] }, base: 0 }, A)).status, 200);
  let since = 0, got = 0, pages = 0;
  for (;;) { const s = (await call('GET', '/api/sync?since=' + since, undefined, A)).json; got += s.docs.length; pages++; since = s.rev; if (!s.more) break; }
  assert.ok(pages >= 2, 'needed more than one page: ' + pages);
  assert.ok(got >= keys.length, 'all documents arrived: ' + got);
});

test('ndjson helper handles an empty account', () => {
  const out = toNdjson({ tx: [] }); assert.equal(out.trim().split('\n').length, 1);
});

test('changing the password signs out other devices', async () => {
  const bad = await call('POST', '/api/auth/password', { current: 'nope nope nope', next: 'brand new password' }, A); assert.equal(bad.status, 401);
  const weak = await call('POST', '/api/auth/password', { current: 'correct horse battery', next: 'short' }, A); assert.equal(weak.status, 400);
  const r = await call('POST', '/api/auth/password', { current: 'correct horse battery', next: 'brand new password' }, A);
  assert.equal(r.status, 200);
  assert.equal((await call('GET', '/api/me', undefined, B)).status, 401, 'old token is dead');
  assert.equal((await call('GET', '/api/me', undefined, r.json.token)).status, 200, 'new token works');
  assert.equal((await call('POST', '/api/auth/login', { username: 'uttam', password: 'correct horse battery' })).status, 401);
  A = r.json.token;
  const out = await call('POST', '/api/auth/logout-all', {}, A);
  assert.equal((await call('GET', '/api/me', undefined, A)).status, 401); A = out.json.token;
  assert.equal((await call('GET', '/api/me', undefined, A)).status, 200);
});

test('CORS: the Android origin is allowed, others get no headers', async () => {
  const ok = await call('GET', '/api/health', undefined, undefined, { Origin: 'https://localhost' });
  assert.equal(ok.headers.get('access-control-allow-origin'), 'https://localhost');
  const no = await call('GET', '/api/health', undefined, undefined, { Origin: 'https://evil.example' });
  assert.equal(no.headers.get('access-control-allow-origin'), null);
});

test('sign-up can be closed, and capped', async () => {
  const closed = createApp({ getDb: () => dbh, cfg: { ...cfg, allowSignup: false } });
  const s1 = await new Promise(r => { const s = closed.listen(0, () => r(s)); });
  const r1 = await fetch(`http://127.0.0.1:${s1.address().port}/api/auth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'third', password: 'third password' }) });
  assert.equal(r1.status, 403); s1.close();
  assert.equal((await call('POST', '/api/auth/register', { username: 'third', password: 'third password' })).status, 201);
  assert.equal((await call('POST', '/api/auth/register', { username: 'fourth', password: 'fourth password' })).status, 403, 'MAX_USERS reached');
});

test('a large body is refused', async () => {
  const big = { data: { tx: [] }, pad: 'x'.repeat(3 * 1024 * 1024), base: 0 };
  assert.equal((await call('PUT', '/api/docs/tx_2026-01', big, A)).status, 413);
});

test('deleting the account removes the user and the data', async () => {
  assert.equal((await call('DELETE', '/api/account', { password: 'wrong' }, A)).status, 401);
  assert.equal((await call('DELETE', '/api/account', { password: 'brand new password' }, A)).status, 200);
  assert.equal((await call('GET', '/api/me', undefined, A)).status, 401);
  assert.equal(await dbh.docs.countDocuments({ u: (await dbh.users.findOne({ username: 'other' }))._id }), 1, 'other users keep their data');
  assert.equal(await dbh.users.countDocuments({ username: 'uttam' }), 0);
});
