import { appEnvironment } from './environment.ts'

const canonicalOrigin = 'https://gameofcreation.tech'
const legacyHosts = new Set(['tdspace.onrender.com', 'www.gameofcreation.tech'])

export function canonicalRedirect(
  host: string | null,
  url: { pathname: string; search: string },
  env = process.env,
) {
  if (appEnvironment(env) !== 'production' || env.SERVER_URL?.replace(/\/$/, '') !== canonicalOrigin) return null
  if (!host || !legacyHosts.has(host.toLowerCase().replace(/:443$/, ''))) return null
  if (url.pathname === '/api/health' || url.pathname === '/api/health/deep' || url.pathname.startsWith('/api/webhooks/')) return null

  // Concatenating the path keeps even a path beginning with // on the fixed origin.
  return Response.redirect(canonicalOrigin + url.pathname + url.search, 308)
}
