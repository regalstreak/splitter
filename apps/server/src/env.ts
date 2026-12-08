export type Env = {
  DB: D1Database
  SYNC_BACKEND_DO: DurableObjectNamespace
  AI?: { run: (model: string, input: unknown) => Promise<unknown> }

  APP_SCHEME: string
  PUBLIC_URL: string
  DEV_MODE: string
  INBOUND_EMAIL_DOMAIN: string
  GOOGLE_CLIENT_ID: string
  GMAIL_PUBSUB_TOPIC: string

  // secrets (.dev.vars locally, `wrangler secret put` in prod)
  JWT_SECRET: string
  TOKEN_ENC_KEY: string
  GOOGLE_CLIENT_SECRET?: string
  PUBSUB_VERIFY_TOKEN?: string
  EXPO_ACCESS_TOKEN?: string
}

export const isDev = (env: Env) => env.DEV_MODE === 'true'
