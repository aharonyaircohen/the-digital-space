// Deployment-only credential boundary check. The runtime (DATABASE_URL) and the
// explicit owner connection (MIGRATION_DATABASE_URL) must target the same
// database/host/port but use different roles. An absent override uses DATABASE_URL.
// Errors are sanitized: no URL, host, username or password is echoed to deploy logs.

const POSTGRES = new Set(['postgres:', 'postgresql:'])
// node-postgres query parameters can override URL authority credentials/targets
// or switch roles through startup options. Validate the connection we will use.
const OVERRIDES = new Set(['user', 'password', 'host', 'port', 'database', 'dbname', 'options'])

export function parsePostgresUrl(value, name) {
  let url
  try {
    if (value) url = new URL(value)
  } catch {
    // Swallow parse details; they can contain credentials.
  }
  if (!url || !POSTGRES.has(url.protocol) || !url.hostname || !url.pathname.slice(1)) {
    throw new Error(`${name} must be a valid PostgreSQL URL`)
  }
  if ([...url.searchParams.keys()].some(key => OVERRIDES.has(key))) {
    throw new Error(`${name} must not override its connection identity through query parameters`)
  }
  let username
  try {
    username = decodeURIComponent(url.username)
  } catch {
    throw new Error(`${name} has an invalid username`)
  }
  if (!username) throw new Error(`${name} must include a username`)
  let database
  try {
    database = decodeURI(url.pathname.slice(1))
  } catch {
    throw new Error(`${name} must be a valid PostgreSQL URL`)
  }
  // Treat an omitted port as the PostgreSQL default so ":5432" and no port agree.
  const port = url.port || '5432'
  return {hostname: url.hostname, port, database, username}
}

export function assertMigrationUrls(env = process.env) {
  const runtimeRaw = typeof env.DATABASE_URL === 'string' ? env.DATABASE_URL.trim() : ''
  const migrationRaw = typeof env.MIGRATION_DATABASE_URL === 'string' ? env.MIGRATION_DATABASE_URL.trim() : ''
  // Bootstrap still requires its own runtime connection; never promote the owner URL.
  if (!runtimeRaw) throw new Error('DATABASE_URL is required')
  const runtime = parsePostgresUrl(runtimeRaw, 'DATABASE_URL')

  // A missing migration override reuses the validated runtime connection.
  if (!migrationRaw) return runtimeRaw
  const migration = parsePostgresUrl(migrationRaw, 'MIGRATION_DATABASE_URL')
  if (runtime.hostname !== migration.hostname || runtime.port !== migration.port
    || runtime.database !== migration.database) {
    throw new Error('Migration and runtime URLs must target the same database, host and port')
  }
  if (runtime.username === migration.username) {
    throw new Error('Migration and runtime URLs must use different roles')
  }
  return migrationRaw
}
