import { timingSafeEqual } from 'node:crypto'
import type { JWTPayload } from 'jose'
import type { GoogleConfig } from './google-config'
import { learnerReturn } from './google-config'
import { attemptLifetime, googleAttemptCookie, googleSessionCookie, opaque, requestCookie, secureCookie, sessionLifetime } from './google-store'

type Store = {
  createAttempt(browser: string, nonce: string, next: string, previous: string | null): Promise<void>
  hasAttempt(browser: string): Promise<boolean>
  consumeAttempt(browser: string, nonce: string): Promise<{next: string; previousHash: string | null} | null>
  resolveLearner(sub: string, email: string): Promise<{id: number; role: string} | null>
  issue(id: number): Promise<string>
  revokePrevious(value: string | null): Promise<void>
  revoke(id: string | null): Promise<void>
  canReadCourse(id: number, course: number): Promise<boolean>
}
export type GoogleAuditOutcome = 'callback_invalid' | 'callback_retry' | 'identity_conflict' |
  'tester_denied' | 'login_no_access' | 'login_ok' | 'logout_ok' | 'logout_failed'

type Dependencies = {
  config(): GoogleConfig | null
  store(config: GoogleConfig): Promise<Store>
  audit(outcome: GoogleAuditOutcome): void
  verify(credential: string, aud: string): Promise<JWTPayload>
}
const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }
const missing = () => new Response(null, {status: 404, headers})
const invalid = () => new Response(null, {status: 403, headers})
const csrf = (a?: string | null, b?: string | null) => {
  if (!a || !b || a.length > 512 || b.length > 512) return false
  const l = Buffer.from(a), r = Buffer.from(b)
  return l.length === r.length && timingSafeEqual(l, r)
}

async function readText(req: Request, max: number) {
  if (!req.body || (req.headers.has('content-length') && Number(req.headers.get('content-length')) > max)) throw new Error('Invalid body size')
  const stream = req.body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  while (true) {
    const result = await stream.read()
    if (result.done) break
    length += result.value.length
    if (length > max) { await stream.cancel(); throw new Error('Invalid body size') }
    chunks.push(result.value)
  }
  return Buffer.concat(chunks).toString('utf8')
}

export function buildGoogleHandlers(deps: Dependencies) {
  function redirect(origin: string, path: string, cookies: string[] = []) {
    const h = new Headers({...headers, Location: origin + path})
    for (const value of cookies) h.append('Set-Cookie', value)
    return new Response(null, {status: 303, headers: h})
  }
  const expiredAttempt = secureCookie(googleAttemptCookie, '', 0, 'None')
  return {
    async attempt(req: Request) {
      const cfg = deps.config()
      if (!cfg) return missing()
      if (req.headers.get('origin') !== cfg.origin || !req.headers.get('content-type')?.startsWith('application/json')) return invalid()
      try {
        const input = JSON.parse(await readText(req, 2048))
        const next = learnerReturn(input?.next)
        const previousBrowser = requestCookie(req, googleAttemptCookie)
        const browser = previousBrowser && /^[\w-]{43}$/.test(previousBrowser) ? previousBrowser : opaque()
        const nonce = opaque()
        await (await deps.store(cfg)).createAttempt(browser, nonce, next, requestCookie(req, googleSessionCookie))
        return Response.json({nonce}, {headers: {...headers, 'Set-Cookie': secureCookie(googleAttemptCookie, browser, attemptLifetime, 'None')}})
      } catch { return new Response(null, {status: 400, headers}) }
    },
    async callback(req: Request) {
      const cfg = deps.config()
      if (!cfg) return missing()
      const retry = (reason: 'google_retry' | 'google_existing' | 'google_not_enabled') => {
        deps.audit(reason === 'google_existing' ? 'identity_conflict' : reason === 'google_not_enabled' ? 'tester_denied' : 'callback_retry')
        return redirect(cfg.origin, '/login?notice=' + reason, [expiredAttempt])
      }
      const badCallback = () => { deps.audit('callback_invalid'); return invalid() }
      try {
        if (!req.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')) return badCallback()
        const form = new URLSearchParams(await readText(req, 24 * 1024))
        if (form.getAll('g_csrf_token').length !== 1 || form.getAll('credential').length !== 1 ||
            !csrf(requestCookie(req, 'g_csrf_token'), form.get('g_csrf_token'))) return badCallback()
        const browser = requestCookie(req, googleAttemptCookie)
        const credential = form.get('credential')
        if (!browser || !credential) return retry('google_retry')
        const db = await deps.store(cfg)
        if (!(await db.hasAttempt(browser))) return retry('google_retry')
        const claims = await deps.verify(credential, cfg.clientID)
        if (claims.aud !== cfg.clientID || typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 255 ||
            typeof claims.nonce !== 'string' || claims.email_verified !== true || typeof claims.email !== 'string' || claims.email.length > 254) return retry('google_retry')
        const requested = await db.consumeAttempt(browser, claims.nonce)
        if (!requested) return retry('google_retry')
        const normalized = claims.email.trim().toLowerCase()
        const domain = normalized.split('@')[1]
        // Google is authoritative for Gmail and verified Workspace addresses.
        if (domain !== 'gmail.com' && (typeof claims.hd !== 'string' || claims.hd.toLowerCase() !== domain)) return retry('google_not_enabled')
        if (!cfg.allowlist.has(normalized)) return retry('google_not_enabled')
        const learner = await db.resolveLearner(claims.sub, normalized)
        if (!learner || learner.role !== 'learner') return retry('google_existing')
        const next = learnerReturn(requested.next)
        const canAccess = next === '/learn' || await db.canReadCourse(learner.id, Number(next.split('/')[2]))
        // Retire any prior Google session in this browser and always issue a new token.
        await db.revokePrevious(requested.previousHash)
        const session = await db.issue(learner.id)
        deps.audit(canAccess ? 'login_ok' : 'login_no_access')
        return redirect(cfg.origin, canAccess ? next : '/learn?notice=no_access', [
          expiredAttempt, secureCookie(googleSessionCookie, session, sessionLifetime, 'Lax'),
        ])
      } catch { return retry('google_retry') }
    },
    async logout(req: Request) {
      const cfg = deps.config()
      if (!cfg) return missing()
      if (req.headers.get('origin') !== cfg.origin) return invalid()
      try {
        await (await deps.store(cfg)).revoke(requestCookie(req, googleSessionCookie))
        deps.audit('logout_ok')
        return new Response(null, {status: 204, headers: {...headers, 'Set-Cookie': secureCookie(googleSessionCookie, '', 0, 'Lax')}})
      } catch { deps.audit('logout_failed'); return new Response(null, {status: 503, headers}) }
    },
  }
}
