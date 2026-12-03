# Kharcha

Personal finance for one person: spending, budget, goals, loans, cards, insurance, net worth, month-end forecast, bank-statement import. Dark, fast, works offline. Built for Android first.

Your data lives in **your own MongoDB database** behind a small API you host. The app keeps a full copy on the phone, so it opens instantly and works with no signal; changes queue up and sync when you are back online.

```
Android app (APK)  ──https──▶  Kharcha API (backend/)  ──▶  MongoDB Atlas
 local copy, offline            accounts, sync, import/export   your database
 knows only the API address     holds the database password     nobody else has it
```

The database password exists in one place: the API host's environment variables. It is never in the app, never in GitHub.

## Set it up (about 30 minutes, once)

**1. Database.** In [MongoDB Atlas](https://www.mongodb.com/cloud/atlas) create a free M0 cluster. Database Access: add a user with a strong password. Network Access: allow `0.0.0.0/0` (hosts like Render have no fixed IP; the password and TLS are what protect it). Connect > Drivers > copy the `mongodb+srv://…` string and put your password in it.

**2. API.** Push this folder to a private GitHub repository. On [Render](https://render.com): New > Blueprint > pick the repository (`render.yaml` is included). Paste the Atlas string when it asks for `MONGODB_URI`. Wait for it to go live and note the address, for example `https://kharcha-api.onrender.com`. Open `/api/health`; you should see `{"ok":true,…}`. A private repository needs the Render GitHub app to be given access first, and there is a no-Blueprint route too: see [DEPLOY.md](DEPLOY.md), which also lists what each start-up error means.

Any other host works the same way: set the variables from `backend/.env.example` and run `node server.js`. A `Dockerfile` is in `backend/`.

> Do not commit a real `.env`. `.gitignore` blocks it, but check before you push. If the Atlas string ever lands in a repository, rotate that database user's password in Atlas straight away.

**3. App.** In the repository: Settings > Secrets and variables > Actions > **Variables** > New variable `KHARCHA_API_URL` = your API address (no trailing slash). It is not a secret.

**4. APK.** Actions tab > **Build Android APK** > Run workflow. In about 8 minutes download the **kharcha-apk** artifact, unzip, copy `kharcha.apk` to the phone, install.

**5. First launch.** Enter your numbers, then Settings > Account and sync > Create account. When you have created your account, set `ALLOW_SIGNUP=false` on the API host so nobody else can.

### Keep your data across app updates

A build without a signing key uses a throwaway debug key, and Android will not install a new APK over one signed differently (you would uninstall first, which wipes the local copy; with sync on, your data is safe on the server and comes back when you sign in). To update in place, sign every build with the same key, once:

```bash
keytool -genkeypair -v -keystore kharcha.jks -alias kharcha -keyalg RSA -keysize 2048 -validity 10000
base64 -w0 kharcha.jks        # macOS: base64 -i kharcha.jks
```

Add repository secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` (`kharcha`). Keep `kharcha.jks` somewhere safe.

## Getting data in and out

| What | How |
|---|---|
| Backup from the phone | Settings > Your data > Backup (JSON) |
| Restore | Settings > Your data > Restore from backup (replaces everything, then syncs up) |
| Spreadsheets | Transactions / Goals / Debts / Insurance as CSV |
| Send to someone | Share report: one HTML page (or CSV) with the numbers you choose |
| Bank statements | Activity > Import CSV. Rules in Settings > Category rules (Swiggy, Blinkit, Namma Metro, Udemy and similar are pre-set) |
| Straight from the database | Settings > Account and sync > Download backup (JSON) or Export for analytics (NDJSON) |

NDJSON is one entity per line (`_type`: `profile`, `category`, `goal`, `loan`, `card`, `policy`, `asset`, `tx`), so it loads into a lake as is:

```python
df = spark.read.json("kharcha-2026-11-17.ndjson")
tx = df.where("_type = 'tx'").selectExpr("id", "to_date(d) as d", "kind", "cat", "amt", "note", "mode")
tx.groupBy("cat").sum("amt").show()
```

The same exports are available from the API with `curl` (see `backend/README.md`).

## How sync behaves

- Every entry carries a last-changed time; deletions leave a small marker. Two phones that edit different things merge cleanly; if both edit the same entry, the later edit wins.
- Settings (budget limits, goals, loans, cards, policies) are one document: the later save wins.
- Signing in on a second phone: if it only has the example data, your account's data simply loads. If both have data, you choose: use the account's, merge both, or replace the account with this phone.
- Offline changes are kept across app restarts and uploaded when the network is back. The pill in the top bar shows the state; tap it to sync now.
- "Sign out" keeps the data on the phone. "Sign out everywhere" ends every session on every device.

## Develop

```bash
npm ci
npm run serve                      # builds and serves www/ at http://localhost:5173
KHARCHA_API_URL=http://localhost:8080 node build.mjs
cd backend && npm ci && node --env-file=.env server.js
```

The app is plain HTML, CSS and JavaScript with no dependencies. The source is ordered parts in `src/`; `node build.mjs` joins them into `www/index.html`, writes `www/sw.js` (cache name is a content hash, so updates roll out on the next open) and `dist/kharcha-artifact.html` (the variant for Claude artifacts, which uses the artifact's own storage instead of the API).

To build locally with Android Studio instead of GitHub Actions: `npx cap add android`, `npx capacitor-assets generate --android`, `npm run android:sync`, `npx cap open android`.

## Things worth knowing

- **Sign-in token.** Stored in the app's local storage on the phone (60 days by default). Anyone with the unlocked phone can open the app; use your phone lock.
- **Android cloud backup.** The generated app keeps Android's default `allowBackup`. To turn that off set `android:allowBackup="false"` in `android/app/src/main/AndroidManifest.xml` after `cap add`.
- **HTTPS only.** The app refuses a plain `http://` API address (except localhost), and Android blocks it anyway.
- **App id.** `app.kharcha`. Change it in `capacitor.config.json` before the first install if you want your own.

## Layout checks

`qa/layout-audit.js` opens every screen and sheet of the built app in Chromium under Android-like conditions (six screen sizes from a 280 px foldable cover screen to a tablet, display-cutout and navigation-bar insets, text scale 1 to 1.5, landscape, and a stress data set with long names and very large amounts) and fails on overflow, clipped text or numbers, overlapping elements, content under the system bars or behind the bottom bar, and unreachable buttons.

```bash
npm run build && npm i --no-save playwright && npx playwright install chromium
node qa/layout-audit.js --quick      # a few minutes; ONLY=phone360 FZ=1 --shots keeps screenshots in qa/out/
```

It cannot replace a phone: the real keyboard, WebView and system bars are only approximated. Known edge: at 320 px width, 150 % text and the keyboard open, the first field of the sign-in sheet can sit partly below the fold until you scroll.
