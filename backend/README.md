# Kharcha API

Express 5 + the official MongoDB driver. Accounts (username and password), per-user sync, import and export. About 600 lines, no framework beyond Express.

## Run

```bash
cp .env.example .env     # fill in MONGODB_URI and JWT_SECRET
npm ci
node --env-file=.env server.js        # Node 20.6+
curl localhost:8080/api/health        # {"ok":true,"signup":true}
```

Docker: `docker build -t kharcha-api . && docker run --env-file .env -p 8080:8080 kharcha-api`.

Environment: `MONGODB_URI`, `MONGODB_DB` (default `kharcha`), `JWT_SECRET` (32+ chars), `CORS_ORIGINS`, `ALLOW_SIGNUP`, `MAX_USERS`, `TOKEN_DAYS`, `PORT`. See `.env.example`.

## Data model

- `users`: `username` (unique), scrypt `pass`, `tv` (token version), `rev` (per-user write counter), lockout fields.
- `docs`: one row per `{u, k}`. `k` is `meta` (settings, goals, loans, cards, policies, assets, rules) or `tx_YYYY-MM` (that month's entries plus deletion markers). `rev` comes from the user's counter on every write, so "what changed since N" is one indexed query. `del: true` is a tombstone.

## API

All JSON. Everything except register, login and health needs `Authorization: Bearer <token>`.

| | |
|---|---|
| `POST /api/auth/register` `{username, password}` | 201 `{token, user}`; 403 when sign-ups are closed or `MAX_USERS` is reached |
| `POST /api/auth/login` | `{token, user}`; 5 wrong passwords lock the account for 15 minutes |
| `GET /api/me` | username, created, rev, document count |
| `POST /api/auth/password` `{current, next}` | new token; all other sessions end |
| `POST /api/auth/logout-all` | new token; all other sessions end |
| `DELETE /api/account` `{password}` | deletes the user and every document |
| `GET /api/sync?since=N` | `{rev, more, docs:[{k, rev, del, data}]}` in pages of 200 |
| `PUT /api/docs/:k` `{data, base}` | 200 `{rev}`; 409 `{error:"conflict", doc}` when `base` is not the stored revision; 422 when invalid |
| `GET /api/export` | the full backup (same shape as the app's JSON backup) |
| `GET /api/export?format=ndjson` | one entity per line |
| `POST /api/import` | body is a backup; replaces the account's data (8 MB limit) |
| `GET /api/health?deep=1` | pings MongoDB |

```bash
T=$(curl -s -X POST $API/api/auth/login -H 'Content-Type: application/json' \
      -d '{"username":"uttam","password":"…"}' | jq -r .token)
curl -s -H "Authorization: Bearer $T" "$API/api/export?format=ndjson" > kharcha.ndjson
curl -s -H "Authorization: Bearer $T" -H 'Content-Type: application/json' \
     --data-binary @kharcha-backup.json $API/api/import
```

## Security notes

- Passwords: scrypt (N=32768, r=8, p=1), constant-time compare, a dummy hash for unknown usernames so timing does not reveal which exist.
- Sessions: HS256 JWT with a per-user version, so password change and "sign out everywhere" revoke old tokens.
- Rate limits on auth (30 per 15 min per IP) and the API; Helmet headers; CORS allowlist; body size limits; document keys validated (no `$` or `.` in field names).
- Writes are optimistic: a stale write gets a 409 with the current document, never a silent overwrite.
- Registration closes when `ALLOW_SIGNUP=false`. Set it once your account exists.

## Tests

```bash
MONGODB_URI=mongodb://127.0.0.1:27017 npm test      # 17 API tests against a real MongoDB-compatible server, 8 start-up tests
```

## Start-up errors

`server.js` checks its settings and the database before it listens. On failure it prints one sentence and the fix, then exits with code 1, so the host's deploy log shows the cause. It never prints the password, only the cluster host. The usual causes are listed in [`../DEPLOY.md`](../DEPLOY.md#troubleshooting).

## Hosting notes

- Render, Railway, Fly, Koyeb, any Docker host: `node server.js`. Free tiers sleep when idle; the first request after a break is slow, and the app queues changes until it answers.
- `vercel.json` and `api/index.js` run the same app as a serverless function. That adapter has not been exercised against a live Vercel deployment; use a long-running host unless you want to try it.
- Atlas M0 is plenty: a year of daily entries is a few hundred KB.
