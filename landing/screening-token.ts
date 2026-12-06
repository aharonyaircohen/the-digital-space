import {createHmac, timingSafeEqual} from 'node:crypto'

export const screeningCookiePath = '/courses/masa-banishima'
export const screeningTokenTtlSeconds = 7200
export const screeningCookieMaxAge = screeningTokenTtlSeconds
export const screeningTokenKeyDomain = 'the-digital-space:screening-token:v1'
export const screeningTokenMaxLength = 4096

export type ScreeningTokenEnv = Record<string, string | undefined>
export type ScreeningTokenOptions = {
  env?: ScreeningTokenEnv
  now?: number
}
export type ScreeningTokenPayload = {
  recordId: number
  version: string
  issuedAt: number
}

export function screeningCookieOptions(env: ScreeningTokenEnv = process.env) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    path: screeningCookiePath,
    secure: env.NODE_ENV === 'production',
    maxAge: screeningCookieMaxAge,
  }
}

function signingKey(secret: string) {
  return createHmac('sha256', secret).update(screeningTokenKeyDomain).digest()
}

function secretFrom(options: ScreeningTokenOptions) {
  const secret = (options.env ?? process.env).PAYLOAD_SECRET
  return typeof secret === 'string' && secret.length > 0 ? secret : null
}

function clockFrom(options: ScreeningTokenOptions) {
  const now = options.now ?? Math.floor(Date.now() / 1000)
  return Number.isSafeInteger(now) && now >= 0 ? now : null
}

function isRecordId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function isVersion(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 128
}

function isIssuedAt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

// The token carries only the screening record id, the config version and the
// issue time. Answers are discarded and NEVER stored.
export function signScreeningToken(
  input: {recordId: number; version: string},
  options: ScreeningTokenOptions = {},
): string | null {
  if (!input || typeof input !== 'object') return null
  const {recordId, version} = input
  if (!isRecordId(recordId) || !isVersion(version)) return null

  const secret = secretFrom(options)
  const issuedAt = clockFrom(options)
  if (!secret || issuedAt === null) return null

  const payload = Buffer.from(JSON.stringify({recordId, version, issuedAt})).toString('base64url')
  const signature = createHmac('sha256', signingKey(secret)).update(payload).digest('base64url')
  return `${payload}.${signature}`
}

export function verifyScreeningToken(
  token: unknown,
  version: string,
  options: ScreeningTokenOptions = {},
): ScreeningTokenPayload | null {
  if (!isVersion(version)) return null
  if (typeof token !== 'string' || token.length === 0 || token.length > screeningTokenMaxLength) return null

  const parts = token.split('.')
  if (parts.length !== 2) return null
  const [payloadPart, signaturePart] = parts
  if (!payloadPart || !signaturePart) return null
  if (!/^[A-Za-z0-9_-]+$/.test(payloadPart)) return null
  if (!/^[A-Za-z0-9_-]{43}$/.test(signaturePart)) return null

  const secret = secretFrom(options)
  const now = clockFrom(options)
  if (!secret || now === null) return null

  const expectedSignature = createHmac('sha256', signingKey(secret)).update(payloadPart).digest('base64url')
  if (signaturePart.length !== expectedSignature.length) return null
  if (!timingSafeEqual(Buffer.from(signaturePart), Buffer.from(expectedSignature))) return null

  const payloadBytes = Buffer.from(payloadPart, 'base64url')
  if (payloadBytes.toString('base64url') !== payloadPart) return null

  let parsed: unknown
  try {
    parsed = JSON.parse(payloadBytes.toString('utf8'))
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null

  const payload = parsed as Record<string, unknown>
  const keys = Object.keys(payload)
  if (keys.length !== 3) return null
  if (!['recordId', 'version', 'issuedAt'].every((key) => Object.prototype.hasOwnProperty.call(payload, key))) {
    return null
  }
  // Reject non-canonical JSON too, including duplicate keys and extra whitespace.
  if (JSON.stringify(parsed) !== payloadBytes.toString('utf8')) return null

  const {recordId, version: tokenVersion, issuedAt} = payload
  if (!isRecordId(recordId) || !isVersion(tokenVersion) || !isIssuedAt(issuedAt)) return null
  if (tokenVersion !== version) return null
  if (issuedAt > now) return null
  if (now - issuedAt >= screeningTokenTtlSeconds) return null

  return {recordId, version: tokenVersion, issuedAt}
}

