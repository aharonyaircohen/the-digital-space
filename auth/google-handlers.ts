import {masaJourneyEnabled,masaConsentPath} from '../journey/policy.ts'
import type { JWTPayload } from 'jose'
import { googleCallbackPath, googleRegistrationPath, isCourseRegistrationPath, learnerReturn, type GoogleConfig } from './google-config.ts'
import {
  attemptLifetime,
  deniedLifetime,
  googleAttemptCookie,
  googleDeniedCookie,
  googleSessionCookie,
  isOpaque,
  oauthProof,
  opaque,
  requestCookie,
  sameNonce,
  secureCookie,
  sessionLifetime,
  signDeniedValue,
} from './google-tokens.ts'
import { isRegistrationOpen } from '../landing/site.ts'
import type { Identity } from './learner-identity.ts'
import { maskEmail } from '../app/(learner)/_components/auth-notices.ts'

import {chronicDehydrationEntry, chronicDehydrationOpenEnabled} from '../courses/chronic-dehydration-policy.ts'

type Store = {
  createAttempt(browser: string, state: string, next: string, previous: string | null): Promise<void>
  consumeAttempt(browser: string, state: string): Promise<{ next: string; previousHash: string | null } | null>
  signIn(identity: Identity, previousHash: string | null, intent?: string): Promise<{ reason: string } | { id: number; session: string; courseId?: number }>
  revoke(session: string | null): Promise<void>
  canReadAnyCourse(id: number): Promise<boolean>
  canReadCourse(id: number, course: number): Promise<boolean>
}
type Dependencies = {
  config(): GoogleConfig | null
  store(): Promise<Store>
  audit(outcome: string, request: Request): void
  exchange(code: string, verifier: string, config: GoogleConfig): Promise<string>
  verify(credential: string, aud: string): Promise<JWTPayload>
}

const privateHeaders = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }
const missing = () => new Response(null, {status: 404, headers: privateHeaders})
const invalid = () => new Response(null, {status: 403, headers: privateHeaders})

function redirect(url: string, cookies: string[] = []) {
  const headers = new Headers({...privateHeaders, Location: url})
  for (const cookie of cookies) headers.append('Set-Cookie', cookie)
  return new Response(null, {status: 303, headers})
}

export function buildGoogleHandlers(deps: Dependencies) {
  const expiredAttempt = secureCookie(googleAttemptCookie, '', 0)
  const expiredDenied = secureCookie(googleDeniedCookie, '', 0)
  return {
    async attempt(req: Request) {
      const cfg = deps.config()
      if (!cfg) return missing()
      if (req.method !== 'POST' || req.headers.get('origin') !== cfg.origin || req.headers.get('sec-fetch-site') === 'cross-site') return invalid()
      const query = new URL(req.url).searchParams
      if (query.getAll('next').length > 1) return invalid()
      const next = learnerReturn(query.get('next'))
      if (next === chronicDehydrationEntry && !chronicDehydrationOpenEnabled()) return missing()
      try {
        const browser = opaque()
        const state = opaque()
        const { nonce, challenge } = oauthProof(state, cfg.clientSecret)
        await (await deps.store()).createAttempt(browser, state, next, requestCookie(req, googleSessionCookie))
        const authorize = new URL('https://accounts.google.com/o/oauth2/v2/auth')
        authorize.search = new URLSearchParams({
          client_id: cfg.clientID, redirect_uri: cfg.origin + googleCallbackPath, response_type: 'code',
          scope: 'openid email', state, nonce, code_challenge: challenge, code_challenge_method: 'S256',
          prompt: 'select_account',
        }).toString()
        // Clear any previous denied cookie when starting a new Google attempt
        return redirect(authorize.href, [secureCookie(googleAttemptCookie, browser, attemptLifetime), expiredDenied])
      } catch {
        deps.audit('attempt_failed', req)
        return redirect(cfg.origin + (next === chronicDehydrationEntry ? chronicDehydrationEntry : '/login') + '?notice=google_retry', [expiredAttempt])
      }
    },
    async callback(req: Request) {
      const cfg = deps.config()
      if (!cfg) return missing()
      let freeIntent = false
      const fail = (outcome: string, notice = 'google_retry', maskedEmail: string | null = null) => {
        deps.audit(outcome, req)
        const cookies = [expiredAttempt]
        // When google_denied has no usable email, clear the previous denied cookie
        if (notice === 'google_denied' && maskedEmail) {
          cookies.push(secureCookie(googleDeniedCookie, signDeniedValue(maskedEmail, cfg.clientSecret), deniedLifetime))
        } else if (notice === 'google_denied' && !maskedEmail) {
          // Clear previous denied cookie when no usable email
          cookies.push(expiredDenied)
        }
        return redirect(cfg.origin + (freeIntent ? chronicDehydrationEntry : '/login') + '?notice=' + notice, cookies)
      }
      try {
        const query = new URL(req.url).searchParams
        const browser = requestCookie(req, googleAttemptCookie)
        const state = query.get('state')
        if (!isOpaque(browser) || !isOpaque(state) || query.getAll('state').length !== 1) return fail('state_invalid')
        const db = await deps.store()
        const attempt = await db.consumeAttempt(browser, state)
        if (!attempt) return fail('state_invalid')
        freeIntent = attempt.next === chronicDehydrationEntry
        if (freeIntent && !chronicDehydrationOpenEnabled()) return fail('free_unavailable')
        if (query.has('error')) return fail('oauth_cancelled')
        const code = query.get('code')
        if (!code || code.length > 2048 || query.getAll('code').length !== 1) return fail('code_invalid')
        const { nonce, verifier } = oauthProof(state, cfg.clientSecret)
        const claims = await deps.verify(await deps.exchange(code, verifier, cfg), cfg.clientID)
        if (claims.aud !== cfg.clientID || typeof claims.sub !== 'string' ||
          !/^[A-Za-z0-9_-]{1,255}$/.test(claims.sub) || !sameNonce(claims.nonce, nonce)) return fail('token_invalid')
        const email = typeof claims.email === 'string' ? claims.email.trim().toLowerCase() : ''
        const maskedEmail = email ? maskEmail(email) : null
        const learner = await db.signIn({ sub: claims.sub, email: claims.email, email_verified: claims.email_verified }, attempt.previousHash, freeIntent ? chronicDehydrationEntry : masaJourneyEnabled() && attempt.next===masaConsentPath ? masaConsentPath : undefined)
        if ('reason' in learner) return fail(learner.reason, 'google_denied', maskedEmail)
        if (freeIntent) {
          if (!Number.isSafeInteger(learner.courseId) || learner.courseId! <= 0) return fail('free_unavailable')
          deps.audit('login_ok', req)
          return redirect(cfg.origin + '/learn/' + learner.courseId, [
            expiredAttempt, secureCookie(googleSessionCookie, learner.session, sessionLifetime),
          ])
        }
        let next = learnerReturn(attempt.next)
        if (next === '/learn' && isRegistrationOpen() && !await db.canReadAnyCourse(learner.id)) {
          next = googleRegistrationPath
        }
        const canAccess = isCourseRegistrationPath(next) || next === '/learn' || await db.canReadCourse(learner.id, Number(next.split('/')[2]))
        deps.audit(canAccess ? 'login_ok' : 'login_no_access', req)
        return redirect(cfg.origin + (canAccess ? next : '/learn?notice=no_access'), [
          expiredAttempt, secureCookie(googleSessionCookie, learner.session, sessionLifetime),
        ])
      } catch { return fail('callback_failed') }
    },
    async logout(req: Request) {
      const cfg = deps.config()
      if (!cfg) return missing()
      if (req.headers.get('origin') !== cfg.origin) return invalid()
      try {
        await (await deps.store()).revoke(requestCookie(req, googleSessionCookie))
        deps.audit('logout_ok', req)
        return new Response(null, {status: 204, headers: {...privateHeaders, 'Set-Cookie': secureCookie(googleSessionCookie, '', 0)}})
      } catch { deps.audit('logout_failed', req); return new Response(null, {status: 503, headers: privateHeaders}) }
    },
  }
}
