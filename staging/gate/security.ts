import {createHash, randomUUID, scrypt, timingSafeEqual} from 'node:crypto'
import {SignJWT, jwtVerify} from 'jose'
import {csrfSeconds, gateOrigin, sessionSeconds, type GateCredentials} from './config.ts'

export async function verifyPassword(password: string, credentials: GateCredentials) {
  const size = Buffer.byteLength(password, 'utf8')
  if (size < 1 || size > 1024) return false
  const actual = await new Promise<Buffer>((resolve, reject) => {
    scrypt(password, credentials.salt, 32, {N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024},
      (error, value) => error ? reject(error) : resolve(value))
  })
  return timingSafeEqual(actual, credentials.derived)
}

export type TokenPurpose = 'preview-access' | 'preview-csrf'
const lifetime = (purpose: TokenPurpose) => purpose === 'preview-access' ? sessionSeconds : csrfSeconds
const version = (credentials: GateCredentials) => createHash('sha256').update(credentials.hash).digest('hex')

export async function issueToken(credentials: GateCredentials, purpose: TokenPurpose, now = Math.floor(Date.now() / 1000)) {
  return new SignJWT({purpose, version: version(credentials)})
    .setProtectedHeader({alg: 'HS256', typ: 'JWT'}).setAudience('staging-preview')
    .setIssuer(gateOrigin).setIssuedAt(now).setExpirationTime(now + lifetime(purpose))
    .setJti(randomUUID()).sign(credentials.key)
}

export async function validToken(token: string | undefined, credentials: GateCredentials, purpose: TokenPurpose, now = Math.floor(Date.now() / 1000)) {
  if (!token || token.length > 2048) return false
  try {
    const {payload, protectedHeader} = await jwtVerify(token, credentials.key, {
      algorithms: ['HS256'], audience: 'staging-preview', issuer: gateOrigin, currentDate: new Date(now * 1000),
    })
    return protectedHeader.typ === 'JWT' && payload.purpose === purpose && payload.version === version(credentials)
      && Number.isInteger(payload.iat) && Number.isInteger(payload.exp)
      && payload.iat! >= 0 && payload.iat! <= now && payload.exp! > now
      && payload.exp! - payload.iat! === lifetime(purpose)
      && typeof payload.jti === 'string' && /^[a-f0-9-]{36}$/.test(payload.jti)
  } catch { return false }
}

// Decode a bounded number of times to reject double-encoded redirect ambiguity.
// Output always remains a relative reference against the fixed deployment origin.
export function safeNext(input: string | null | undefined) {
  if (!input || input.length > 2048 || !input.startsWith('/') || input.startsWith('//')) return '/'
  let decoded = input
  for (let count = 0; count < 5; count++) {
    if (/[\\\u0000-\u001f\u007f]/.test(decoded) || /%(?:2f|5c|0[0-9a-f]|1[0-9a-f]|7f)/i.test(decoded)) return '/'
    if (!decoded.startsWith('/') || decoded.startsWith('//')) return '/'
    if (!decoded.includes('%')) break
    try {
      const next = decodeURIComponent(decoded)
      if (next === decoded) break
      decoded = next
    } catch { return '/' }
  }
  if (decoded.includes('%')) return '/'
  try {
    const target = new URL(input, gateOrigin)
    const decodedTarget = new URL(decoded, gateOrigin)
    if (target.origin !== gateOrigin || target.username || target.password
      || decodedTarget.pathname === '/_staging-gate' || decodedTarget.pathname.startsWith('/_staging-gate/')) return '/'
    return target.pathname + target.search + target.hash
  } catch { return '/' }
}

export function trustedPost(headers: Headers) {
  return headers.get('origin') === gateOrigin
    && !['cross-site', 'none'].includes(headers.get('sec-fetch-site') || '')
}

// Render's client-IP overwrite semantics have not been independently established.
// Deliberately use one shared process bucket instead of trusting forwarded IPs.
export class GateLimiter {
  private entries = new Map<string, {count: number, until: number}>()
  private running = 0
  private readonly clock: () => number
  private readonly capacity: number
  constructor(clock = Date.now, capacity = 10000) { this.clock = clock; this.capacity = capacity }
  attempt(key = 'shared') {
    const now = this.clock()
    for (const [name, entry] of this.entries) if (entry.until <= now) this.entries.delete(name)
    let entry = this.entries.get(key)
    if (!entry) {
      if (this.entries.size >= this.capacity) return 900
      entry = {count: 0, until: now + 900000}
      this.entries.set(key, entry)
    }
    if (entry.count >= 5 || this.running >= 4) return Math.max(1, Math.ceil((entry.until - now) / 1000))
    entry.count++
    this.running++
    return 0
  }
  release() { this.running = Math.max(0, this.running - 1) }
}

// Called on IncomingMessage.url before WHATWG/Next URL normalization.
export function ambiguousRawPath(path: string) {
  return path.includes('\\') || /%(?:2f|5c)/i.test(path)
    || /(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i.test(path)
}
