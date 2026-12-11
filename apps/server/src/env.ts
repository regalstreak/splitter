export type Env = {
  DB: D1Database
  SYNC_BACKEND_DO: DurableObjectNamespace
  /** Server-side LiveStore clients (MCP), one per user and store. */
  STORE_CLIENT_DO: DurableObjectNamespace
  /** OAuth 2.1 state for MCP clients (grants, tokens, registered clients). */
  OAUTH_KV: KVNamespace
  /** Injected by @cloudflare/workers-oauth-provider. */
  OAUTH_PROVIDER: import('@cloudflare/workers-oauth-provider').OAuthHelpers
  AI?: { run: (model: string, input: unknown) => Promise<unknown> }

  /** "1": the old LiveStore sync endpoint refuses connections (data moved to D1 scopes). */
  LIVESTORE_FROZEN?: string
  /** Protects /admin/* (one-off maintenance such as the LiveStore → D1 migration). */
  ADMIN_SECRET?: string

  APP_SCHEME: string
  PUBLIC_URL: string
  /** Where the web app lives when it isn't served by this Worker (e.g. https://gosplitter.com on Vercel). */
  WEB_URL?: string
  INBOUND_EMAIL_DOMAIN: string
  GOOGLE_CLIENT_ID: string
  /** "1" lets users link Gmail (restricted scope: needs Google verification + CASA). Off: forwarding only. */
  GMAIL_CONNECT?: string
  GMAIL_PUBSUB_TOPIC: string
  /** Audience configured on the Pub/Sub push subscription (OIDC token `aud`). */
  PUBSUB_AUDIENCE: string
  /** Service account the Pub/Sub subscription authenticates as (OIDC token `email`). */
  PUBSUB_SERVICE_ACCOUNT: string
  /** iOS bundle id / Services ID accepted as the `aud` of Sign in with Apple tokens (comma-separated). */
  APPLE_AUDIENCES: string
  /** Sender for login codes, e.g. "Splitter <login@splitter.app>". */
  EMAIL_FROM: string

  // secrets (.dev.vars locally, `wrangler secret put` in prod)
  /** HMAC key for OTPs. 32+ random bytes. */
  AUTH_SECRET: string
  TOKEN_ENC_KEY: string
  GOOGLE_CLIENT_SECRET?: string
  EXPO_ACCESS_TOKEN?: string
  RESEND_API_KEY?: string
  /** HMAC secret shared with the mx.gosplitter.com pipe (infra/mx). /inbound/mail is closed without it. */
  MX_INBOUND_SECRET?: string
  /**
   * Local development only. Never set this in production: it enables name-only test accounts,
   * simulated bank alerts, and returns login codes in API responses. Set it in `.dev.vars`.
   */
  DEV_MODE?: string
  /**
   * Comma-separated origins allowed to call the API cross-origin (e.g. the Expo web dev server).
   * Production web is served by this Worker (same origin), so leave it unset there.
   */
  WEB_ORIGINS?: string
  /** "email:123456": a fixed sign-in for App Store / Play reviewers. Secret; unset = off. */
  REVIEW_LOGIN?: string
  /** Shown on the privacy / terms pages and in support links, e.g. "Splitter (Neil …)". */
  LEGAL_ENTITY?: string
  SUPPORT_EMAIL?: string
  /** For iOS universal links (apple-app-site-association): Apple Developer Team ID. */
  APPLE_TEAM_ID?: string
  /** For Android app links (assetlinks.json): signing cert SHA-256 fingerprints, comma-separated. */
  ANDROID_CERT_SHA256?: string
  /** The web app (Expo web export). Bound in wrangler.jsonc → "assets". */
  ASSETS?: Fetcher
}

export const isDev = (env: Env) => env.DEV_MODE === 'true'

/** The web app's origin: WEB_URL when it's hosted separately, else this Worker. */
export const webUrl = (env: Env) => (env.WEB_URL || env.PUBLIC_URL).replace(/\/$/, '')

/** Fail closed if a production deploy is misconfigured. */
export const configProblems = (env: Env): string[] => {
  const problems: string[] = []
  if (!env.AUTH_SECRET || env.AUTH_SECRET.length < 32) problems.push('AUTH_SECRET missing or too short')
  if (!env.TOKEN_ENC_KEY) problems.push('TOKEN_ENC_KEY missing')
  if (!isDev(env)) {
    if (!env.PUBLIC_URL.startsWith('https://')) problems.push('PUBLIC_URL must be https in production')
  }
  return problems
}
