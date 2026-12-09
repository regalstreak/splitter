export type Env = {
  DB: D1Database
  SYNC_BACKEND_DO: DurableObjectNamespace
  AI?: { run: (model: string, input: unknown) => Promise<unknown> }

  APP_SCHEME: string
  PUBLIC_URL: string
  INBOUND_EMAIL_DOMAIN: string
  GOOGLE_CLIENT_ID: string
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
  /**
   * Local development only. Never set this in production: it enables name-only test accounts,
   * simulated bank alerts, and returns login codes in API responses. Set it in `.dev.vars`.
   */
  DEV_MODE?: string
}

export const isDev = (env: Env) => env.DEV_MODE === 'true'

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
