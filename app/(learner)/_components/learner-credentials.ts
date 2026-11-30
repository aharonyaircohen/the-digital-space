import { googleSessionCookie, requestCookie } from '../../../auth/google-tokens.ts'

// Payload reads `${cookiePrefix}-token`; this app keeps the default "payload" prefix.
const payloadTokenCookie = 'payload-token'

/** Presence-only check for credentials the app's JWT and Google learner strategies can use. */
export function hasSessionCredentials(headers: Headers): boolean {
  const authorization = headers.get('authorization')
  if (authorization?.startsWith('Bearer ') && authorization.slice('Bearer '.length)) return true
  if (authorization?.startsWith('JWT ') && authorization.slice('JWT '.length)) return true
  return Boolean(requestCookie({ headers }, payloadTokenCookie) || requestCookie({ headers }, googleSessionCookie))
}
