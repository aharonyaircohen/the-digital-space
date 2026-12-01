import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

export const googleAttemptCookie = '__Host-tds-google-attempt'
export const googleSessionCookie = '__Host-tds-google-session'
export const googleDeniedCookie = '__Host-tds-google-denied'
export const attemptLifetime = 300
export const sessionLifetime = 6 * 60 * 60
export const deniedLifetime = 300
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

export function signDeniedValue(value: string, secret: string): string {
  const b64Value = Buffer.from(value).toString('base64url')
  const signature = createHmac('sha256', secret).update(b64Value).digest('base64url')
  return b64Value + '.' + signature
}

export function verifyDeniedValue(signedValue: string, secret: string): string | null {
  const periodIndex = signedValue.lastIndexOf('.')
  if (periodIndex <= 0) return null
  const b64Value = signedValue.substring(0, periodIndex)
  const signature = signedValue.substring(periodIndex + 1)
  const expected = createHmac('sha256', secret).update(b64Value).digest('base64url')
  if (Buffer.from(signature).length !== Buffer.from(expected).length) return null
  if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null
  try {
    return Buffer.from(b64Value, 'base64url').toString('utf8')
  } catch {
    return null
  }
}
