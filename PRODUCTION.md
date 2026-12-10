# Going to production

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
- Android package / iOS bundle ID: `me.neilagarwal.splitter` (was `com.regalstreak.splitter`; the server still accepts the old one for Apple sign-in and universal links during the switch).
- EAS project `@dhaiwat10/splitter`. Android release keystore: `.secrets/splitter-android.jks` (+ `.keystore.txt`), also uploaded to EAS as "Splitter release key". Its SHA-256 is `ANDROID_CERT_SHA256` in wrangler.jsonc.
- iOS: Apple team SBX85HC7ML (Dhaiwat Pandya, Individual). The new bundle ID needs an App ID + profile from the first `eas build -p ios` (Apple login) and a new App Store Connect app; put its id back in eas.json `submit.production.ios.ascAppId`.

