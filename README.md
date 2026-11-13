# Kharcha

Personal finance that stays on your phone: spending, budget, goals, loans, cards, insurance, net worth, month-end forecast and bank-statement import. Dark, offline, no account, no server. Share a monthly report (HTML or CSV) with anyone.

One codebase, three ways to run it:

| | How | Data lives |
|---|---|---|
| Android app (APK) | GitHub Actions builds it for you, see below | On the phone |
| Installable web app (PWA) | Host `www/` anywhere (Vercel config included), open on the phone, Add to Home screen | In that browser |
| Claude artifact | `dist/kharcha-artifact.html` | Your Claude account |

The APK and the PWA are the same files. There is no cross-device sync in them; use Settings > Backup (JSON) and Restore from backup to move data.

## Build the APK (about 10 minutes, once)

You need a GitHub account. No Android Studio, no SDK on your machine.

1. Create a private repository and push this folder to it.
2. Open the repository's **Actions** tab, pick **Build Android APK**, press **Run workflow**. It also runs on every push to `main`.
3. When it finishes (about 5 to 8 minutes), open the run and download the **kharcha-apk** artifact. Unzip it to get `kharcha.apk`.
4. Copy `kharcha.apk` to the phone, open it, allow "install unknown apps" for the app you opened it from, install.

The workflow generates the Android project from `capacitor.config.json` on every run, so the repository stays small and always matches the pinned Capacitor version.

### Keep your data across updates

A build without a signing key uses a throwaway debug key. Android refuses to install a new APK over an old one signed with a different key, so you would have to uninstall first, and uninstalling deletes the data. Export a backup first, or sign every build with the same key. To do that once:

```bash
keytool -genkeypair -v -keystore kharcha.jks -alias kharcha \
  -keyalg RSA -keysize 2048 -validity 10000
base64 -w0 kharcha.jks        # macOS: base64 -i kharcha.jks
```

Add three repository secrets (Settings > Secrets and variables > Actions):

- `ANDROID_KEYSTORE_BASE64`: the base64 output
- `ANDROID_KEYSTORE_PASSWORD`: the password you chose
- `ANDROID_KEY_ALIAS`: `kharcha`

Keep `kharcha.jks` somewhere safe. If you lose it, future builds cannot update the installed app. The workflow then builds a release APK and signs it with your key.

## Develop

```bash
npm ci
npm run serve        # builds and serves www/ at http://localhost:5173
```

The app is plain HTML, CSS and JavaScript with no dependencies. The source is split into ordered parts in `src/`; `node build.mjs` joins them into `www/index.html`, writes `www/sw.js` (cache name is a content hash, so updates roll out on the next open) and `dist/kharcha-artifact.html`.

To build locally with Android Studio instead: `npx cap add android`, `npx capacitor-assets generate --android`, `npm run android:sync`, `npx cap open android`.

## Things worth knowing

- **Sharing.** Insights > Share report (also in Settings) exports the month as a report anyone can open in a browser, or a CSV summary for a spreadsheet. You pick what goes in; by default transactions, loans and cards stay out. The report page has a Print or save as PDF button. Transactions, goals, debts and insurance also export as separate CSVs.
- **Backups.** Everything is in the app's local storage. Settings > Backup (JSON) writes a full backup; Restore from backup reads it back. On Android the export opens the share sheet so you can send it to Drive or save it to Files.
- **Android cloud backup.** The generated app keeps Android's default `allowBackup`, so Google may include the app data in your device backup and restore it on a new phone. To turn that off, set `android:allowBackup="false"` in `android/app/src/main/AndroidManifest.xml` after `cap add`.
- **App id.** `app.kharcha` (see `capacitor.config.json`). Change it before the first install if you want your own; changing it later installs as a different app.
- **Statement import** handles CSV exports from banks and credit cards (HDFC, ICICI, SBI, Axis style layouts). Import runs on the phone; nothing is uploaded. Re-importing the same file skips rows already added.
- **Tax estimate** uses the new regime for FY 2026-27 and is an estimate, not advice.
- The palette (need, want, saving, out of budget, danger zone) is deliberately muted. Every coloured bar also has a text label, so nothing depends on colour alone.
