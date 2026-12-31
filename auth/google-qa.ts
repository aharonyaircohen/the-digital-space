// KOD-134 staging-only Google sign-in seam.
//
// NODE_ENV is deliberately NOT consulted: the staging start script sets Node's
// production mode on purpose, so it can never be a mock switch. Enablement is
// derived only from explicit server-side staging markers, and anything missing,
// unknown or contradictory fails closed.
//
// Nothing here accepts caller-supplied identity. Email and subject are derived
// from a cryptographically random per-run id plus fixed entry labels, always on
// the reserved example.invalid domain.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { isOpaque, oauthProof } from './google-tokens.ts'
import { readCaptureConfig } from '../emails/capture.ts'
import type { Identity } from './learner-identity.ts'

type Environment = Readonly<Record<string, string | undefined>>

export const qaStagingServiceID = 'srv-dc3hk5gu01pc73emb7n0'
export const qaStagingOrigin = 'https://course-hub-private-preview.onrender.com'
export const qaEntries = ['login', 'course'] as const
export type QaEntry = typeof qaEntries[number]

export type QaSeam = {
  origin: string
  serviceID: string
  captureDirectory: string
  clientID: string
  clientSecret: string
}

const productionHost = 'gameofcreation.tech'
const runIDPattern = /^[a-f0-9]{32}$/
const entryPattern = /^(login|course)$/
const subjectPattern = /^kod134-qa-(login|course)-([a-f0-9]{32})$/
const emailLocalPrefix = 'kod134-qa-'
const emailDomain = 'example.invalid'
const codePrefix = 'kod134-qa-code'
const tokenPrefix = 'kod134-qa-token'

function isProductionHost(host: string) {
  const lower = host.toLowerCase()
  return lower === productionHost || lower.endsWith('.' + productionHost)
}

function httpsOrigin(value: string | undefined) {
  if (!value) return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null
    return url
  } catch {
    return null
  }
}

// Resolve the public origin with the existing server convention: an explicit
// SERVER_URL wins, otherwise the Render-provided external hostname.
function publicOrigin(env: Environment) {
  if (env.SERVER_URL) return httpsOrigin(env.SERVER_URL)
  const host = env.RENDER_EXTERNAL_HOSTNAME
  if (!host || !/^[a-z0-9][a-z0-9-]+\.onrender\.com$/.test(host)) return null
  return httpsOrigin('https://' + host)
}

function qaClientSecret(env: Environment) {
  // Deterministic per deployment, never logged and not a provider credential.
  return createHash('sha256').update('kod134-qa-client:' + (env.PAYLOAD_SECRET || '')).digest('base64url')
}

export function qaGoogleSeam(env: Environment = process.env): QaSeam | null {
  if (env.APP_ENV !== 'staging') return null
  if (env.QA_GOOGLE_MOCK_ENABLED !== 'true') return null
  if (env.RENDER_SERVICE_ID !== qaStagingServiceID) return null
  const origin = publicOrigin(env)
  if (!origin || origin.origin !== qaStagingOrigin) return null
  // Any supplied public marker that contradicts staging is a refusal, not a fallback.
  for (const key of ['SERVER_URL', 'NEXT_PUBLIC_SERVER_URL', 'RENDER_EXTERNAL_HOSTNAME']) {
    const value = env[key]
    if (!value) continue
    try {
      const host = new URL(value.includes('://') ? value : 'https://' + value).hostname
      if (isProductionHost(host)) return null
    } catch {
      return null
    }
  }
  let capture
  try {
    capture = readCaptureConfig(env)
  } catch {
    return null
  }
  if (!capture) return null
  return {
    origin: origin.origin,
    serviceID: qaStagingServiceID,
    captureDirectory: capture.directory,
    clientID: 'kod134-qa-client',
    clientSecret: qaClientSecret(env),
  }
}

export function qaClientConfig(env: Environment = process.env) {
  const seam = qaGoogleSeam(env)
  return seam ? { clientID: seam.clientID, clientSecret: seam.clientSecret, origin: seam.origin } : null
}

export function newQaRunID() {
  return randomBytes(16).toString('hex')
}

export function isQaRunID(value: unknown): value is string {
  return typeof value === 'string' && runIDPattern.test(value)
}

export function derivedQaIdentity(runID: string, entry: QaEntry): Identity {
  if (!isQaRunID(runID) || !entryPattern.test(entry)) throw new Error('Invalid QA run id or entry')
  return {
    sub: `${emailLocalPrefix}${entry}-${runID}`,
    email: `${emailLocalPrefix}${entry}-${runID}@${emailDomain}`,
    email_verified: true,
  }
}

export function isQaMockCode(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(codePrefix + '.')
}

export function isQaMockToken(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(tokenPrefix + '.')
}

function parseFixture(value: string, prefix: string) {
  const parts = value.split('.')
  if (parts.length !== 4 || parts[0] !== prefix || !entryPattern.test(parts[1]) || !runIDPattern.test(parts[2]) || !isOpaque(parts[3])) return null
  return { entry: parts[1] as QaEntry, runID: parts[2], proof: parts[3] }
}

// The browser intercept builds this code only after the real attempt created
// state/cookie. It is accepted only when the PKCE verifier matches that state.
export function qaMockAuthCode(runID: string, entry: QaEntry, state: string) {
  if (!isQaRunID(runID) || !entryPattern.test(entry) || !isOpaque(state)) throw new Error('Invalid QA auth code input')
  return `${codePrefix}.${entry}.${runID}.${state}`
}

export function qaExchangeMockCode(code: string, verifier: string, config: { clientSecret: string }): string | null {
  const parsed = parseFixture(code, codePrefix)
  if (!parsed || !isOpaque(verifier)) return null
  const { nonce, verifier: expected } = oauthProof(parsed.proof, config.clientSecret)
  if (Buffer.from(verifier).length !== Buffer.from(expected).length || !timingSafeEqual(Buffer.from(verifier), Buffer.from(expected))) return null
  return `${tokenPrefix}.${parsed.entry}.${parsed.runID}.${nonce}`
}

export function qaVerifyMockCredential(credential: string, audience: string) {
  const parsed = parseFixture(credential, tokenPrefix)
  if (!parsed) return null
  const identity = derivedQaIdentity(parsed.runID, parsed.entry)
  return { ...identity, aud: audience, nonce: parsed.proof }
}

export type QaExistingRow = { id: number; role: string; disabled: boolean; google_subject: string | null }

// Account-linking guard: never attach the seam to an unrelated existing email
// row, a protected/admin/disabled user, or a different run-owned subject.
export async function qaSignInGuard(identity: Identity, rowsForEmail: (email: string) => Promise<QaExistingRow[]>) {
  const sub = typeof identity.sub === 'string' ? identity.sub : ''
  const email = typeof identity.email === 'string' ? identity.email.trim().toLowerCase() : ''
  const match = subjectPattern.exec(sub)
  if (!match || identity.email_verified !== true || email !== `${emailLocalPrefix}${match[1]}-${match[2]}@${emailDomain}`) return { reason: 'unverified' as const }
  const rows = await rowsForEmail(email)
  if (rows.length > 1) return { reason: 'unknown_email' as const }
  const row = rows[0]
  if (!row) return null
  if (row.id === 4 || row.role !== 'learner' || row.disabled || row.google_subject !== sub) return { reason: 'already_bound' as const }
  return null
}

export function maskQaEmail(value: string) {
  const at = value.indexOf('@')
  if (at < 0) return '***'
  return value.slice(0, 2) + '***' + value.slice(at)
}

// Live dependency selection shared by the real wiring and its tests: a
// mock-prefixed value is handled here or rejected, never passed to the real
// provider. Non-prefixed values always use the real dependency.
export async function qaExchange(code: string, verifier: string, config: { clientSecret: string }, realExchange: () => Promise<string>) {
  if (!isQaMockCode(code)) return realExchange()
  const seam = qaGoogleSeam()
  const token = seam ? qaExchangeMockCode(code, verifier, config) : null
  if (!token) throw new Error('QA mock code rejected')
  return token
}

export async function qaVerify<T>(credential: string, audience: string, realVerify: () => Promise<T>): Promise<T | NonNullable<ReturnType<typeof qaVerifyMockCredential>>> {
  if (!isQaMockToken(credential)) return realVerify()
  const seam = qaGoogleSeam()
  const claims = seam && audience === seam.clientID ? qaVerifyMockCredential(credential, audience) : null
  if (!claims) throw new Error('QA mock credential rejected')
  return claims
}

/** Exact verified KOD134 login identity; domain/name resemblance alone grants nothing. */
export function simulationQaIdentity(identity: Identity) {
  const match = /^kod134-qa-login-([a-f0-9]{32})$/.exec(identity.sub)
  return identity.email_verified === true && !!match &&
    identity.email === derivedQaIdentity(match[1], 'login').email
}
