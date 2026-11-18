import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { ObjectId } from 'mongodb';
import { USERNAME, cleanUsername, goodPassword, hashPassword, verifyPassword, burnPasswordCheck, signToken, readToken } from './auth.js';
import { DOC_KEY, validDoc, monthOf } from './validate.js';
import { putDoc, wire } from './docs.js';
import { assembleState, toNdjson } from './export.js';

const LOCK_AFTER = 5, LOCK_MS = 15 * 60 * 1000;

export function createApp({ getDb, cfg, limits = {} }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(cors({
    origin: (origin, cb) => cb(null, !origin || cfg.origins.includes(origin)),
    methods: ['GET', 'POST', 'PUT', 'DELETE'], allowedHeaders: ['Authorization', 'Content-Type'], maxAge: 86400
  }));
  app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  app.use('/api/import', express.json({ limit: '8mb' }));
  app.use(express.json({ limit: '2mb' }));
  app.use(async (req, res, next) => { req.dbh = await getDb(); next(); });

  const mk = (max, windowMs = 15 * 60 * 1000) => rateLimit({ windowMs, limit: max, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'too_many_requests' } });
  const authLimit = mk(limits.auth ?? 30), apiLimit = mk(limits.api ?? 1500);

  async function needAuth(req, res, next) {
    const t = await readToken(cfg, req.headers.authorization);
    if (!t || !ObjectId.isValid(t.id)) return res.status(401).json({ error: 'unauthorized' });
    const user = await req.dbh.users.findOne({ _id: new ObjectId(t.id) }, { projection: { username: 1, tv: 1, rev: 1, createdAt: 1, pass: 1 } });
    if (!user || (user.tv || 0) !== t.tv) return res.status(401).json({ error: 'unauthorized' });
    req.user = user;
    next();
  }

  app.get('/', (req, res) => res.json({ name: 'kharcha-api', ok: true }));
  app.get('/api/health', async (req, res) => {
    if (req.query.deep) await req.dbh.db.command({ ping: 1 });
    res.json({ ok: true, signup: cfg.allowSignup });
  });

  /* ---- accounts ---- */
  app.post('/api/auth/register', authLimit, async (req, res) => {
    const username = cleanUsername(req.body?.username), password = req.body?.password;
    if (!USERNAME.test(username)) return res.status(400).json({ error: 'bad_username', message: 'Use 3 to 32 letters, numbers, dot, dash or underscore.' });
    if (!goodPassword(password)) return res.status(400).json({ error: 'bad_password', message: 'Use at least 8 characters.' });
    if (!cfg.allowSignup) return res.status(403).json({ error: 'signup_closed' });
    const { users } = req.dbh;
    if (await users.countDocuments() >= cfg.maxUsers) return res.status(403).json({ error: 'signup_closed' });
    const user = { username, pass: await hashPassword(password), tv: 0, rev: 0, fails: 0, createdAt: new Date() };
    try { user._id = (await users.insertOne(user)).insertedId; }
    catch (e) {
      if (e && e.code === 11000) return res.status(409).json({ error: 'username_taken' });
      throw e;
    }
    res.status(201).json({ token: await signToken(cfg, user), user: { username, rev: 0 } });
  });

  app.post('/api/auth/login', authLimit, async (req, res) => {
    const username = cleanUsername(req.body?.username), password = req.body?.password;
    if (!USERNAME.test(username) || typeof password !== 'string' || password.length > 128) return res.status(400).json({ error: 'invalid' });
    const { users } = req.dbh;
    const user = await users.findOne({ username });
    if (!user) { await burnPasswordCheck(password); return res.status(401).json({ error: 'bad_credentials' }); }
    if (user.lockUntil && user.lockUntil > new Date()) return res.status(429).json({ error: 'locked', retryAfter: Math.ceil((user.lockUntil - Date.now()) / 1000) });
    if (!(await verifyPassword(password, user.pass))) {
      const fails = (user.fails || 0) + 1;
      await users.updateOne({ _id: user._id }, { $set: fails >= LOCK_AFTER ? { fails: 0, lockUntil: new Date(Date.now() + LOCK_MS) } : { fails } });
      return res.status(401).json({ error: 'bad_credentials' });
    }
    if (user.fails || user.lockUntil) await users.updateOne({ _id: user._id }, { $set: { fails: 0 }, $unset: { lockUntil: '' } });
    res.json({ token: await signToken(cfg, user), user: { username: user.username, rev: user.rev || 0 } });
  });

  app.use('/api', apiLimit);

  app.get('/api/me', needAuth, async (req, res) => {
    const docs = await req.dbh.docs.countDocuments({ u: req.user._id, del: { $ne: true } });
    res.json({ username: req.user.username, createdAt: req.user.createdAt, rev: req.user.rev || 0, docs });
  });

  app.post('/api/auth/password', needAuth, async (req, res) => {
    const { current, next } = req.body || {};
    if (typeof current !== 'string' || !(await verifyPassword(current, req.user.pass))) return res.status(401).json({ error: 'bad_credentials' });
    if (!goodPassword(next)) return res.status(400).json({ error: 'bad_password', message: 'Use at least 8 characters.' });
    const tv = (req.user.tv || 0) + 1;
    await req.dbh.users.updateOne({ _id: req.user._id }, { $set: { pass: await hashPassword(next), tv } });
    res.json({ token: await signToken(cfg, { _id: req.user._id, tv }) });
  });

  app.post('/api/auth/logout-all', needAuth, async (req, res) => {
    const tv = (req.user.tv || 0) + 1;
    await req.dbh.users.updateOne({ _id: req.user._id }, { $set: { tv } });
    res.json({ token: await signToken(cfg, { _id: req.user._id, tv }) });
  });

  app.delete('/api/account', needAuth, async (req, res) => {
    if (typeof req.body?.password !== 'string' || !(await verifyPassword(req.body.password, req.user.pass))) return res.status(401).json({ error: 'bad_credentials' });
    await req.dbh.docs.deleteMany({ u: req.user._id });
    await req.dbh.users.deleteOne({ _id: req.user._id });
    res.json({ ok: true });
  });

  /* ---- sync ---- */
  app.get('/api/sync', needAuth, async (req, res) => {
    const since = Math.max(0, parseInt(req.query.since, 10) || 0), PAGE = 200;
    const rows = await req.dbh.docs.find({ u: req.user._id, rev: { $gt: since } }).sort({ rev: 1 }).limit(PAGE + 1).toArray();
    const more = rows.length > PAGE, page = rows.slice(0, PAGE);
    res.json({ rev: more ? page[page.length - 1].rev : (req.user.rev || 0), more, docs: page.map(wire) });
  });

  app.put('/api/docs/:k', needAuth, async (req, res) => {
    const { k } = req.params, { data, base } = req.body || {};
    if (!DOC_KEY.test(k) || data === undefined || !Number.isInteger(base) || base < 0 || !validDoc(k, data)) return res.status(422).json({ error: 'invalid_doc' });
    const r = await putDoc(req.dbh, req.user._id, k, data, base);
    if (r.conflict) return res.status(409).json({ error: 'conflict', doc: wire(r.conflict) });
    res.json({ rev: r.rev });
  });

  /* ---- data in and out ---- */
  async function loadState(req) {
    const rows = await req.dbh.docs.find({ u: req.user._id, del: { $ne: true } }).toArray();
    return assembleState(rows.map(d => ({ k: d.k, data: d.data })));
  }

  app.get('/api/export', needAuth, async (req, res) => {
    const state = await loadState(req), day = new Date().toISOString().slice(0, 10);
    if (req.query.format === 'ndjson') {
      res.set({ 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Content-Disposition': `attachment; filename="kharcha-${day}.ndjson"` });
      return res.send(toNdjson(state));
    }
    res.set('Content-Disposition', `attachment; filename="kharcha-backup-${day}.json"`);
    res.json(state);
  });

  app.post('/api/import', needAuth, async (req, res) => {
    const b = req.body;
    if (!b || b.app !== 'kharcha' || !Array.isArray(b.tx)) return res.status(400).json({ error: 'not_a_backup' });
    const { tx, app: _a, exported: _e, del: _d, ...meta } = b;
    meta.sample = false;
    const plan = new Map([['meta', meta]]);
    for (const t of tx) {
      if (!t || typeof t.d !== 'string') return res.status(422).json({ error: 'invalid_doc', key: 'tx' });
      const k = 'tx_' + monthOf(t.d);
      if (!plan.has(k)) plan.set(k, { tx: [] });
      plan.get(k).tx.push(t);
    }
    for (const [k, data] of plan) if (!validDoc(k, data)) return res.status(422).json({ error: 'invalid_doc', key: k });
    const have = new Map((await req.dbh.docs.find({ u: req.user._id }).project({ k: 1, rev: 1, del: 1 }).toArray()).map(d => [d.k, d]));
    let n = 0;
    for (const [k, data] of plan) { const r = await putDoc(req.dbh, req.user._id, k, data, have.get(k)?.rev ?? 0); if (r.conflict) return res.status(409).json({ error: 'conflict' }); n++; }
    for (const [k, d] of have) if (!plan.has(k) && !d.del) { await putDoc(req.dbh, req.user._id, k, null, d.rev); n++; }
    res.json({ ok: true, entries: tx.length, docs: n });
  });

  app.use((req, res) => res.status(404).json({ error: 'not_found' }));
  app.use((err, req, res, _next) => {
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'too_large' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'bad_json' });
    console.error('[api]', req.method, req.path, err.code || err.name, err.message);
    res.status(500).json({ error: 'server' });
  });
  return app;
}
