import {createHmac} from 'node:crypto'
import pg from 'pg'
import {assertMigrationUrls} from './migration-urls.mjs'
import {assertConversionRuntime} from '../conversion/runtime-role.ts'

export const runtimeRole = 'masa_staging_runtime'
const marker = 'tds:masa-staging-runtime:v1'
/** Explicit opt-in only, on the one synthetic hosted Staging service. The
 * deployment owner stays in this short-lived parent, never the application. */
export function bootstrapRequested(env = process.env) {
  if (env.STAGING_CONVERSION_RUNTIME_BOOTSTRAP !== 'true') return false
  if (env.APP_ENV !== 'staging' || env.RENDER !== 'true'
    || env.RENDER_SERVICE_ID !== 'srv-dc3hk5gu01pc73emb7n0'
    || env.EMAIL_SENDING_ENABLED !== 'false' || env.WAITLIST_CONVERSION_ENABLED !== 'true'
    || env.MASA_JOURNEY_ENABLED !== 'true' || env.PAYMENT_SIMULATION_ENABLED === 'true'
    || !env.PAYLOAD_SECRET || env.PAYLOAD_SECRET.length < 32) {
    throw new Error('Staging conversion runtime bootstrap refused')
  }
  return true
}

export async function provisionRuntime(owner, password) {
  const db = await owner.connect()
  try {
    await db.query('BEGIN')
    await db.query("SELECT pg_advisory_xact_lock(20261230,135)")
    const {rows:[role]} = await db.query(`SELECT r.oid,shobj_description(r.oid,'pg_authid') marker
      FROM pg_roles r WHERE rolname=$1`, [runtimeRole])
    // Never adopt or change an unrelated pre-existing role.
    if (role && role.marker !== marker) throw new Error('Staging runtime role already exists without ownership marker')
    if (!role) {
      const {rows:[sql]} = await db.query("SELECT format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD %L', $1::text,$2::text) sql", [runtimeRole,password])
      await db.query(sql.sql)
      await db.query(`COMMENT ON ROLE ${runtimeRole} IS '${marker}'`)
    }
    const {rows:[database]} = await db.query('SELECT current_database() name')
    const {rows:[grant]} = await db.query("SELECT format('GRANT CONNECT ON DATABASE %I TO %I', $1::text,$2::text) sql", [database.name,runtimeRole])
    await db.query(grant.sql)
    await db.query(`GRANT USAGE ON SCHEMA public TO ${runtimeRole}`)
    await db.query(`GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO ${runtimeRole}`)
    await db.query(`GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${runtimeRole}`)
    const {rows:tables} = await db.query(`SELECT format('%I.%I',n.nspname,c.relname) name
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relkind IN ('r','p')
      AND c.relname NOT IN ('cms_lifecycle_audit','article_media_bytes','conversion_journal')`)
    for (const table of tables) await db.query(`GRANT INSERT,UPDATE,DELETE ON ${table.name} TO ${runtimeRole}`)
    await db.query(`GRANT INSERT ON article_media_bytes,conversion_journal TO ${runtimeRole}`)
    await db.query('COMMIT')
  } catch (error) {
    await db.query('ROLLBACK')
    throw error
  } finally { db.release() }
}

export async function stagingRuntimeEnvironment(env = process.env) {
  const child = {...env}
  delete child.MIGRATION_DATABASE_URL
  if (!bootstrapRequested(env)) return child
  // Original DATABASE_URL remains the deployment connection in Render. Distinct
  // explicit migration credentials keep their existing validation contract.
  const ownerURL = assertMigrationUrls(env)
  const runtimeURL = new URL(env.DATABASE_URL)
  const password = createHmac('sha256',env.PAYLOAD_SECRET).update(marker+'\0'+runtimeURL.hostname+'\0'+runtimeURL.pathname).digest('hex')
  runtimeURL.username = runtimeRole
  runtimeURL.password = password
  const owner = new pg.Pool({connectionString:ownerURL,max:1,connectionTimeoutMillis:8000,statement_timeout:15000})
  try { await provisionRuntime(owner,password) } finally { await owner.end() }
  const runtime = new pg.Pool({connectionString:runtimeURL.href,max:1,connectionTimeoutMillis:8000,statement_timeout:15000})
  try { await assertConversionRuntime(runtime) } finally { await runtime.end() }
  child.DATABASE_URL = runtimeURL.href
  child.ENFORCE_RESTRICTED_DB_ROLE = 'true'
  return child
}
