# Going to production

## How a release works

Every push to `main` that touches the app runs `.github/workflows/release.yml`:

| What changed | What happens | Who gets it |
|---|---|---|
| JS only (screens, logic) | over-the-air update on the `production` branch | everyone: Play, App Store/TestFlight and APK installs, on their next launch (twice: download, then apply) |
| Native (new library, permission, `app.json`) | version bump + GitHub release, then **store builds on EAS**: iOS → TestFlight automatically; Android `.aab` → Play internal track (once `PLAY_SUBMIT=1`); plus the GitHub APK | testers once the build is processed; store users after you promote it |

Build profiles (`apps/mobile/eas.json`): `production` (store builds, channel `production`),
`apk` (same app as an installable APK for GitHub, channel `apk`), `development`. The old `preview`
profile is gone; its channel, like `apk`, reads the `production` update branch, so one publish
reaches every install. `eas.json` is excluded from the native fingerprint (`.fingerprintignore`),
so changing build or submit settings doesn't cut installed apps off updates.

By hand: `npx eas-cli build -p ios --profile production --auto-submit` (→ TestFlight),
`npx eas-cli build -p android --profile production` (→ `.aab`), or run the workflow with
"store builds" ticked. TestFlight builds expire after 90 days: start a store build at least that
often even without native changes.

## Store launch: what's left (only the account owners can do these)

**Reviewer account** (both stores ask for it): email `reviewer@gosplitter.com`, code `240415`.
Sign-in: "Continue with email" → enter the email → enter the code. It has a demo trip group and
a month of spends. (Server secret `REVIEW_LOGIN`.)

### iOS: public TestFlight (Apple team SBX85HC7ML, account holder: Dhaiwat)
1. App Store Connect → Splitter → **TestFlight → Test Information**: beta app description,
   feedback email `support@gosplitter.com`, marketing URL `https://gosplitter.com`, privacy
   policy URL `https://gosplitter.com/privacy`.
2. **Beta App Review Information**: contact name/email/phone; "Sign-in required" on, with the
   reviewer account above and the sign-in steps as notes.
3. **External Testing → +** new group "Public" → add the latest build → **Submit for Review**
   (first build of each version is reviewed, usually within a day).
4. Once approved: in the group, **Enable Public Link** (up to 10,000 testers) and share it.
   Turn on automatic distribution so later builds of the same version go out without review.
5. Internal testers (team members, no review): **Internal Testing** group with automatic
   distribution; each tester must be an App Store Connect user and use that Apple ID in TestFlight.
6. Before the App Store itself: **App Privacy** questionnaire (same answers as Play's Data
   safety below), screenshots (6.9" and 6.5"), description, keywords, support URL, category
   Finance, age rating.

### Android: Google Play
1. Play Console developer account. **If it's a personal account made after Nov 2023, Google
   requires a closed test with at least 12 testers for 14 days before production**; an
   organisation account (needs a D-U-N-S number) skips that.
2. Create the app: name Splitter, package `me.neilagarwal.splitter`, free, app.
3. **App signing**: choose to use your own key ("Export and upload a key from Java keystore") with
   `.secrets/splitter-android.jks` (same key EAS signs with). That keeps app links working
   (`ANDROID_CERT_SHA256` already matches) and lets people move between the Play and GitHub
   installs. If you let Google generate the key instead, add Play's app-signing SHA-256 to
   `ANDROID_CERT_SHA256` (comma-separated) in `apps/server/wrangler.jsonc` and deploy.
4. **First upload by hand** (Google requires it): download the `.aab` from the latest EAS
   production build (expo.dev → builds) → Testing → Internal testing → Create release → upload.
5. **Automatic uploads after that**: Google Cloud project `gosplitter-app` → IAM → Service accounts
   → create one → Keys → JSON. Play Console → Users and permissions → invite its email with
   release permissions for Splitter. Then `npx eas-cli credentials -p android` → production →
   Google Service Account → upload the JSON. Finally GitHub → repo Settings → Variables →
   `PLAY_SUBMIT` = `1`. Builds then land on the internal track as drafts; once the app has been
   published once, change `releaseStatus` in `eas.json` from `draft` to `completed`.
6. **App content** (Policy → App content):
   - Privacy policy: `https://gosplitter.com/privacy`
   - App access: restricted → the reviewer account above
   - Ads: no. Target audience: 18+. Content rating: questionnaire (utility/finance, no
     violence; users share text only within their own groups)
   - Financial features: expense splitting and personal spend tracking; no loans, payments,
     banking or crypto (UPI "pay" opens the user's own UPI app)
   - Account deletion URL: `https://gosplitter.com/delete-account` (in-app: Me → Delete account)
   - Data safety: collects name, email, user IDs (account); financial info (transactions,
     expenses); emails (bank alert emails forwarded to us, parsed then discarded); device IDs
     (push token). All for app functionality, encrypted in transit, deletable on request, not
     sold or shared for ads.
7. Store listing: short description (80 chars), full description, 512×512 icon, 1024×500
   feature graphic, at least 2 phone screenshots, category Finance, email `support@gosplitter.com`.
8. Promote: internal → closed testing (see 1) → production.

### Optional
- `LEGAL_ENTITY` (server var) is empty, so the policy says "run by the Splitter team". Stores are
  happier with a named person or company, e.g. the developer account holder.


Everything below the line "you provide" is built and tested locally; what's left needs accounts,
keys or decisions that only the owner can make.

## What's ready

- **Server + web app + MCP** in one Cloudflare Worker (`apps/server`), with Durable Objects for
  sync and MCP, D1 for accounts, KV for OAuth. One command sets it up and deploys:
  `pnpm --filter @splitter/server setup:cloudflare [-- --domain splitter.app]`
  (creates D1 + KV, generates AUTH_SECRET / TOKEN_ENC_KEY once, pushes secrets from the
  environment, migrates, builds the web app, deploys, points `eas.json` at the live URL).
- **Security**: strict CSP, no third-party scripts, bearer sessions, hashed tokens, AES-GCM for
  Gmail refresh tokens, server-side authorisation of every group change, rate limits, refusal to
  start in production with dev settings.
- **Store requirements**: privacy policy `/privacy`, terms `/terms`, account deletion page
  `/delete-account` (Play needs a URL) and in-app deletion, reviewer sign-in (`REVIEW_LOGIN`),
  links from sign-in and You.
- **Invite links** `https://<domain>/j/<code>`: open the app when installed (once Team ID /
  signing fingerprint are set), otherwise a page with "Continue on the web".
- **Web**: works in Chrome and Safari (WebKit tested: offline database, reload persistence),
  installable to the iPhone home screen, desktop layout.

## You provide

| # | What | Why | Where it goes |
|---|---|---|---|
| 1 | Cloudflare login (`npx wrangler login`) | deploy | your machine |
| 2 | Domain on Cloudflare (e.g. `splitter.app`) | nicer URL, email forwarding address, universal links | `--domain` |
| 3 | Resend API key + verified sender (e.g. `login@splitter.app`) | email sign-in codes | `RESEND_API_KEY`, `EMAIL_FROM` |
| 4 | Legal name + support email | privacy / terms / store listings | `LEGAL_ENTITY`, `SUPPORT_EMAIL` |
| 5 | Google Cloud OAuth client (web) + consent screen | Google sign-in, Gmail import | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |
| 6 | Gmail verification (restricted scope, ~$540/yr CASA assessment) | Direct Gmail connect. **Skipped:** `GMAIL_CONNECT=0`, users forward alerts to `t_<token>@gosplitter.com` instead (Cloudflare Email Routing catch-all → Worker). Set `GMAIL_CONNECT=1` only after verification. | Google Cloud console |
| 7 | Email Routing catch-all on the domain → Worker | "forward your bank alerts" address | Cloudflare dashboard |
| 8 | Apple Developer account, Team ID | App Store, Sign in with Apple, universal links | `APPLE_TEAM_ID`, EAS |
| 9 | Google Play developer account + app signing SHA-256 | Play Store, app links | `ANDROID_CERT_SHA256`, EAS |
| 10 | Expo account (EAS) + access token, FCM key | builds, push notifications | `EXPO_ACCESS_TOKEN`, EAS credentials. Firebase is on project `gosplitter-app` (Android app `me.neilagarwal.splitter`, `apps/mobile/google-services.json`). FCM V1 key: `.secrets/fcm-service-account.json` (service account `fcm-sender`) → upload with `eas credentials` → Android → FCM V1. |
| 11 | Reviewer email + 6-digit code | store review | `REVIEW_LOGIN` |
| 12 | Store listing: description, screenshots, support URL, privacy answers | store submission | App Store Connect / Play Console |

## App identifiers
- Android package / iOS bundle ID: `me.neilagarwal.splitter` (was `com.regalstreak.splitter`, now retired).
- EAS project `@dhaiwat10/splitter`. Android release keystore: `.secrets/splitter-android.jks` (+ `.keystore.txt`), also uploaded to EAS as "Splitter release key". Its SHA-256 is `ANDROID_CERT_SHA256` in wrangler.jsonc.
- iOS: Apple team SBX85HC7ML (Dhaiwat Pandya, Individual). App Store Connect app id 6846098796 (`submit.production.ios.ascAppId` in eas.json); EAS holds the signing certificate, profile, push key and an App Store Connect API key for submissions.

