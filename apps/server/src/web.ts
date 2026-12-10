/**
 * Serves the web app (Expo web export, bound as ASSETS) from the same Worker as the API, so the
 * browser talks to one origin: no CORS, no third-party origins in the CSP.
 *
 * Routing: browser page loads (and the static build's own files) get the web app; everything else
 * goes to the API. That way /groups is the app on refresh and still JSON for the app's fetches.
 */
import type { Env } from './env.ts'

const STATIC_PREFIXES = ['/_expo/', '/assets/', '/livestore/', '/favicon.ico', '/manifest.json', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png']

/** Server pages a browser navigates to (OAuth hops, invite landing): never the web app. */
const SERVER_PAGES = ['/auth/google/', '/oauth/authorize', '/j/', '/.well-known/', '/privacy', '/terms', '/delete-account']

export const wantsWeb = (request: Request, env: Env) => {
  if (!env.ASSETS || request.method !== 'GET') return false
  const { pathname } = new URL(request.url)
  if (SERVER_PAGES.some((p) => pathname.startsWith(p))) return false
  if (STATIC_PREFIXES.some((p) => pathname.startsWith(p))) return true
  // top-level navigations only: the app's own API calls are fetch() with Accept: application/json
  return request.headers.get('sec-fetch-mode') === 'navigate' || /\btext\/html\b/.test(request.headers.get('accept') ?? '')
}

const csp = (host: string) =>
  [
    "default-src 'self'",
    // the app bundle + LiveStore workers; wasm-unsafe-eval lets SQLite's wasm compile
    "script-src 'self' 'wasm-unsafe-eval'",
    "worker-src 'self'",
    `connect-src 'self' wss://${host}`,
    // react-native-web writes styles at runtime
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "font-src 'self' data:",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join('; ')

export const serveWeb = async (request: Request, env: Env) => {
  // the web app is hosted elsewhere (Vercel): send browsers there, same path
  if (env.WEB_URL && new URL(env.WEB_URL).host !== new URL(request.url).host) {
    const u = new URL(request.url)
    return Response.redirect(`${env.WEB_URL.replace(/\/$/, '')}${u.pathname}${u.search}`, 302)
  }
  const res = await env.ASSETS!.fetch(request)
  const out = new Response(res.body, res)
  const { pathname, host } = new URL(request.url)
  const h = out.headers
  h.set('Content-Security-Policy', csp(host))
  h.set('X-Content-Type-Options', 'nosniff')
  h.set('Referrer-Policy', 'no-referrer')
  h.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()')
  h.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
  // hashed build output never changes; the HTML shell and workers must revalidate
  h.set('Cache-Control', pathname.startsWith('/_expo/static/') || /\.[0-9a-f]{16,}\./.test(pathname) ? 'public, max-age=31536000, immutable' : 'no-cache')
  return out
}
