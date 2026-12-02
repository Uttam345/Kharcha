# Deploying Kharcha

Order matters: **Atlas → Render → GitHub variable → APK → create account → close sign-ups.**
The MongoDB string goes into Render's environment settings and nowhere else.

## 1. Atlas (database)

- Cluster: free M0, any region close to your Render region.
- **Database Access** > Add user > password authentication > role **Read and write to any database**. This is a database user, not your Atlas login. Prefer a password of letters and digits. If you must use symbols, URL-encode them in the connection string (`@` is `%40`, `#` is `%23`, `/` is `%2F`, `:` is `%3A`).
- **Network Access** > Add IP address > **Allow access from anywhere** (`0.0.0.0/0`). Render's free tier has no fixed IP, so a narrower rule will not work. The password and TLS protect the database.
- **Connect > Drivers** > copy the `mongodb+srv://…` string and replace `<db_password>` with the password (angle brackets included). Keep it somewhere private; do not commit it.

## 2. Render (API)

### Option A: Blueprint (uses `render.yaml`)

1. **Let Render see the repository.** The repo is private, so Render can only list it after the Render GitHub app has been given access.
   - Render > Account Settings > Account Security > Git Deployment Credentials > Add credential > GitHub, and approve.
   - Open <https://github.com/apps/render/installations/new>, pick your account, and under **Repository access** choose *Only select repositories* and include `Kharcha` (or *All repositories*). Save.
2. Render dashboard > **New > Blueprint** > **Connect** next to `Uttam345/Kharcha`. If the repo is missing from the list, step 1 is the cause; reload the page after saving.
3. Name: `kharcha-api`. Branch: `main`. Blueprint path: `render.yaml` (the default, it sits at the repo root).
4. Render shows the plan: one web service on the free plan. It asks for `MONGODB_URI` once: paste the Atlas string. Then **Deploy Blueprint**.
5. `JWT_SECRET` is generated for you. Render only asks for `MONGODB_URI` while the Blueprint is first created; to change it later use the service's **Environment** tab.

### Option B: plain Web Service (no Blueprint)

New > **Web Service** > pick the repo, then:

| Field | Value |
|---|---|
| Root Directory | `backend` |
| Runtime | Node |
| Build Command | `npm ci --omit=dev` |
| Start Command | `node server.js` |
| Instance type | Free |
| Health Check Path | `/api/health` |

Environment: `MONGODB_URI` (Atlas string), `JWT_SECRET` (32+ random characters: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`), `NODE_VERSION` = `22`, `MONGODB_DB` = `kharcha`, `ALLOW_SIGNUP` = `true`, `MAX_USERS` = `3`.

### Check it

Open `https://<your-service>.onrender.com/api/health?deep=1`. You should see `{"ok":true,…}`. The deep check pings MongoDB.

The service **Logs** tab says why a deploy failed, in plain words, for example:

```
kharcha-api could not start: Could not reach MongoDB in time.
  -> Atlas > Network Access must allow this server. … add 0.0.0.0/0 …
```

## 3. Point the app at it

Repository > Settings > Secrets and variables > Actions > **Variables** > New variable `KHARCHA_API_URL` = `https://<your-service>.onrender.com` (https, no trailing slash). It is a variable, not a secret. Then Actions > **Build Android APK** > Run workflow, download **kharcha-apk**, install.

An APK built before this variable existed does not know your server. Rebuild after setting it.

## 4. First account

Open the app > Settings > Account and sync > Create account. Then, in Render > Environment, set `ALLOW_SIGNUP` to `false`.

## Troubleshooting

| What you see | Cause | Fix |
|---|---|---|
| Repo missing in Render's list, or "can not access repo" | Render's GitHub app has no access to this private repo | Section 2A step 1; make sure `Kharcha` is ticked under Repository access |
| Blueprint asks for a payment method | The service plan is not free, or the account needs verification | `render.yaml` sets `plan: free` explicitly. If Render still asks, use Option B |
| "MongoDB rejected the username or password" | Wrong user, or a symbol in the password | Use the *database user*; reset the password to letters and digits |
| "Could not reach MongoDB in time" | Atlas Network Access does not include Render | Add `0.0.0.0/0`, wait a minute, redeploy |
| "The MongoDB host name could not be found" | Typo in the cluster address, or paused or deleted cluster | Copy the string again from Connect > Drivers |
| "The MongoDB connection string could not be read" | Unescaped `@ : / ? # [ ] %` in the password | URL-encode it, or choose a simpler password |
| "The database user is not allowed to use this database" | User role too narrow | Database Access > Edit > Read and write to any database |
| Deploy is live but `/api/health` hangs for up to a minute | Free instances sleep after about 15 minutes idle | Normal. The app waits and queues changes |
| App says it cannot reach the server | `KHARCHA_API_URL` was not set when the APK was built, or it is `http://` | Set the variable (https), rebuild the APK |
| "Sign-ups are closed" when creating an account | `ALLOW_SIGNUP=false` or `MAX_USERS` reached | Set `ALLOW_SIGNUP=true` temporarily |
| Browser (not the app) shows a CORS error | Your web address is not in `CORS_ORIGINS` | Add it, comma-separated, no trailing slash |
