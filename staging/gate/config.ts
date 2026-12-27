import {appEnvironment} from '../environment.ts'

export const gateHost = 'course-hub-private-preview.onrender.com'
export const gateOrigin = `https://${gateHost}`
export const sessionCookie = '__Host-staging-gate'
export const csrfCookie = '__Host-staging-gate-csrf'
export const sessionSeconds = 43200
export const csrfSeconds = 600
export type GateEnvironment = Readonly<Record<string, string | undefined>>

// Check intent before importing handlers or interpreting credentials. Caller Host
// never determines activation: an unexpected host on this deployment fails closed.
export function gateIntent(env: GateEnvironment = process.env) {
  return env.STAGING_GATE_ENABLED === '1' && appEnvironment(env) === 'staging'
    && env.RENDER === 'true' && env.RENDER_SERVICE_ID === 'srv-dc3hk5gu01pc73emb7n0'
    && env.RENDER_EXTERNAL_HOSTNAME === gateHost
}

export function gateCredentials(env: GateEnvironment = process.env) {
  const match = /^scrypt\$16384\$8\$1\$([a-f0-9]{32})\$([a-f0-9]{64})$/.exec(env.STAGING_GATE_PASSWORD_HASH || '')
  const secret = env.STAGING_GATE_COOKIE_SECRET || ''
  if (!match || match[0] !== env.STAGING_GATE_PASSWORD_HASH || secret.length !== 64 || !/^[a-f0-9]{64}$/.test(secret)) return null
  return {hash: env.STAGING_GATE_PASSWORD_HASH!, salt: Buffer.from(match[1], 'hex'),
    derived: Buffer.from(match[2], 'hex'), key: Buffer.from(secret, 'hex')}
}
export type GateCredentials = NonNullable<ReturnType<typeof gateCredentials>>
