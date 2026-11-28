import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

export const googleAttemptCookie = '__Host-tds-google-attempt'
export const googleSessionCookie = '__Host-tds-google-session'
export const attemptLifetime = 300
export const sessionLifetime = 6 * 60 * 60
export const opaque = () => randomBytes(32).toString('base64url')
export const isOpaque = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{43}$/.test(value)
export const hash = (value: string) => createHash('sha256').update(value).digest('hex')

export function oauthProof(state: string, secret: string) {
  const nonce = createHmac('sha256', secret).update('nonce:' + state).digest('base64url')
  const verifier = createHmac('sha256', secret).update('pkce:' + state).digest('base64url')
  return { nonce, verifier, challenge: createHash('sha256').update(verifier).digest('base64url') }
}

export function sameNonce(actual: unknown, expected: string) {
  return isOpaque(actual) && timingSafeEqual(Buffer.from(actual), Buffer.from(expected))
}

export function requestCookie(request: Pick<Request, 'headers'>, name: string): string | null {
  const matches = (request.headers.get('cookie') || '').split(';').map(s => s.trim()).filter(s => s.startsWith(name + '='))
  return matches.length === 1 ? matches[0].slice(name.length + 1) : null
}
export function secureCookie(name: string, value: string, age: number) {
  return `${name}=${value}; Path=/; Max-Age=${age}; Secure; HttpOnly; SameSite=Lax`
}
