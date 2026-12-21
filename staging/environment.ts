import { sentryDsn, validateHealthToken } from '../ops/config.ts'
import { readIntegrations } from '../integrations/config.ts'
type Environment = Readonly<Record<string, string | undefined>>
type AppEnvironment = 'local' | 'staging' | 'production'

export function appEnvironment(env: Environment = process.env): AppEnvironment {
  // The existing free Render blueprints use this legacy staging marker.
  const mode = env.APP_ENV ?? (env.PAYLOAD_RENDER_STAGING === '1' ? 'staging' : 'local')
  if (mode === 'local' || mode === 'staging' || mode === 'production') return mode
  throw new Error('APP_ENV must be local, staging, or production')
}

export function isRenderStaging(env: Environment = process.env) {
  return appEnvironment(env) === 'staging'
}

export function isTdspaceStaging(env: Environment = process.env) {
  return isRenderStaging(env) && env.RENDER === 'true'
    && env.RENDER_SERVICE_ID === 'srv-dc3itaq9lscs73b26tl0'
    && env.RENDER_EXTERNAL_HOSTNAME === 'tdspace.onrender.com'
}

export function localPreviewEnabled(env: Environment = process.env) {
  return appEnvironment(env) === 'local' && env.NODE_ENV === 'development'
    && !env.RENDER && !env.PAYLOAD_RENDER_STAGING && env.TDSPACE_LOCAL_PUBLIC_PREVIEW === '1'
}

export function localBenchmarkEnabled(env: Environment = process.env) {
  return appEnvironment(env) === 'local' && env.PAYLOAD_LOCAL_BENCHMARK === '1'
}

export function proofDistDir(env: Environment = process.env) {
  return appEnvironment(env) === 'local' ? env.PAYLOAD_PROOF_DIST || '.next' : '.next'
}

export function mediaDirectory(env: Environment = process.env) {
  return env.PAYLOAD_MEDIA_DIR || 'media'
}

export function readMediaStorage(env: Environment = process.env) {
  const mode = appEnvironment(env)
  const required = ['R2_ACCOUNT_ID', 'R2_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY'] as const
  const [accountId, bucket, accessKeyId, secretAccessKey] = required.map(name => env[name]?.trim() || '')
  if (mode !== 'production' && ![accountId, bucket, accessKeyId, secretAccessKey].some(Boolean)) {
    return { kind: 'disk' as const, directory: mediaDirectory(env) }
  }
  const missing = required.filter(name => !env[name]?.trim())
  if (missing.length) throw new Error('Missing R2 settings: ' + missing.join(', '))
  if (!/^[a-f0-9]{32}$/i.test(accountId)) throw new Error('R2_ACCOUNT_ID must be a Cloudflare account ID')
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) throw new Error('R2_BUCKET must be a valid bucket name')

  let endpoint = `https://${accountId.toLowerCase()}.r2.cloudflarestorage.com`
  if (mode === 'local' && env.NODE_ENV !== 'production' && env.R2_LOCAL_ENDPOINT) {
    const local = parseURL(env.R2_LOCAL_ENDPOINT, 'R2_LOCAL_ENDPOINT')
    if (local.protocol !== 'http:' || local.hostname !== '127.0.0.1' || !local.port || local.href !== local.origin + '/') {
      throw new Error('R2_LOCAL_ENDPOINT must be an HTTP IPv4 loopback origin with a port')
    }
    endpoint = local.origin
  }
  // R2_PUBLIC_URL is intentionally unused for protected course materials.
  return { kind: 'r2' as const, bucket, endpoint, accessKeyId, secretAccessKey }
}

export function publicBootstrapAllowed(path: string[] = [], env: Environment = process.env) {
  const mode = appEnvironment(env)
  if (mode === 'local') return true
  return !path.some(segment => {
    const name = segment.toLowerCase()
    return ['first-register', 'create-first-user'].includes(name)
      || (mode === 'staging' && ['forgot-password', 'reset-password'].includes(name))
  })
}

function parseURL(value: string | undefined, name: string) {
  try {
    if (value) return new URL(value)
  } catch {
    // Keep credentials and invalid input out of error messages.
  }
  throw new Error(name + ' must be a valid URL')
}

function httpsOrigin(value: string | undefined) {
  const origin = parseURL(value, 'SERVER_URL or NEXT_PUBLIC_SERVER_URL')
  if (origin.protocol !== 'https:' || origin.username || origin.password || origin.href !== origin.origin + '/') {
    throw new Error('SERVER_URL or NEXT_PUBLIC_SERVER_URL must be an HTTPS origin')
  }
  return origin.origin
}

// Payload upload URLs and public metadata must resolve the same staging owner.
// This helper needs no database credentials and accepts only Render's host shape.
export function stagingServerURL(env: Environment = process.env) {
  const host = env.RENDER_EXTERNAL_HOSTNAME || ''
  if (env.RENDER !== 'true' || !/^[a-z0-9][a-z0-9-]+\.onrender\.com$/.test(host)) {
    throw new Error('Render staging requires the Render-provided hostname and internal Render Postgres URL')
  }
  return env.SERVER_URL ? httpsOrigin(env.SERVER_URL) : 'https://' + host
}

export function readAppConfig(env: Environment = process.env) {
  const mode = appEnvironment(env)
  const databaseURL = env.DATABASE_URL
  const secret = env.PAYLOAD_SECRET
  if (!databaseURL) throw new Error('DATABASE_URL is required')
  if (!secret || secret.length < 32) throw new Error('PAYLOAD_SECRET must be at least 32 characters')
  const db = parseURL(databaseURL, 'DATABASE_URL')
  if (!['postgres:', 'postgresql:'].includes(db.protocol) || !db.hostname) {
    throw new Error('DATABASE_URL must point to PostgreSQL')
  }

  let serverURL: string | undefined
  if (mode === 'production') {
    serverURL = httpsOrigin(env.SERVER_URL || env.NEXT_PUBLIC_SERVER_URL)
    if (env.PAYLOAD_DROP_DATABASE === 'true') throw new Error('PAYLOAD_DROP_DATABASE is disabled in production')
  } else if (mode === 'staging') {
    serverURL = stagingServerURL(env)
    if (!/^dpg-[a-z0-9]+-[a-z0-9]+$/.test(db.hostname)) {
      throw new Error('Render staging requires the Render-provided hostname and internal Render Postgres URL')
    }
    if (!env.PAYLOAD_MEDIA_DIR?.startsWith('/tmp/')) {
      throw new Error('Set a dedicated /tmp path for synthetic staging media')
    }
  } else {
    if (env.NODE_ENV === 'production' && !localBenchmarkEnabled(env)) {
      throw new Error('A production build requires APP_ENV=production, staging, or an explicit local benchmark')
    }
    if (db.hostname !== '127.0.0.1') throw new Error('Local mode requires IPv4 loopback PostgreSQL')
  }

  readIntegrations(env)
  sentryDsn(env.SENTRY_DSN)
  validateHealthToken(env.HEALTH_TOKEN)
  return { mode, databaseURL, secret, serverURL, mediaStorage: readMediaStorage(env) }
}
