// Render's diagnostic forward runner. Use a bounded watchdog around the full process.
import type { Payload, SanitizedConfig } from 'payload'
import { isRenderStaging, localBenchmarkEnabled } from './environment'

const start = Date.now()
let phase = 'mode'
function mark(next: string, detail = '') {
  phase = next
  console.log(`[migration] +${Date.now() - start}ms ${phase}${detail ? ' ' + detail : ''}`)
}
function sqlState(err: unknown): string {
  let next = err
  for (let attempts = 0; attempts < 4 && next && typeof next === 'object'; attempts++) {
    const {code, cause} = next as {code?: string; cause?: unknown}
    if (typeof code === 'string' && /^[A-Z0-9]{5}$/.test(code)) return code
    next = cause
  }
  return 'unavailable'
}
let payload: Payload | undefined
try {
  const render = isRenderStaging() && process.env.RENDER === 'true'
  const local = process.env.PAYLOAD_MIGRATION_TEST === '1' && localBenchmarkEnabled()
  if (process.env.NODE_ENV !== 'production' || !(render || local)) throw new Error('Explicit staging or isolated local test only')
  if (process.env.PAYLOAD_DROP_DATABASE === 'true') throw new Error('Refusing destructive mode')
  const db = new URL(process.env.DATABASE_URL || '')
  if (!render && db.hostname !== '127.0.0.1') throw new Error('Tests must use loopback')
  if (db.searchParams.has('options')) throw new Error('Unreviewed PG startup options')
  // Generic pg startup options apply to every connection, including Payload native transactions.
  db.searchParams.set('options', '-c lock_timeout=7s -c statement_timeout=25s -c idle_in_transaction_session_timeout=30s')
  process.env.DATABASE_URL = db.href
  process.env.PAYLOAD_MIGRATING = 'true'
  process.env.PGCONNECT_TIMEOUT = '8'
  process.env.PGAPPNAME = 'tds-staging-migrate'
  mark('payload_runtime_import_started')
  const { getPayload } = await import('payload')
  mark('config_import_started')
  const { default: config } = await import('../payload.config')
  const loaded = await config
  mark('config_import_done')
  mark('explicit_migrations_import_started')
  const { migrations } = await import('../migrations/index')
  mark('explicit_migrations_import_done', 'count=' + migrations.length)
  mark('pool_init_started')
  const logger = {destination: {write() {}}, options: {level: 'silent'}} as unknown as SanitizedConfig['logger']
  payload = await getPayload({config: {...loaded, logger}, disableOnInit: true})
  mark('pool_init_done')
  mark('ledger_read_started')
  const { rows } = await payload.db.pool.query(`SELECT to_regclass('public.payload_migrations') AS ledger,
    current_setting('lock_timeout') AS lock_timeout, current_setting('statement_timeout') AS statement_timeout`)
  if (rows[0]?.lock_timeout !== '7s' || rows[0]?.statement_timeout !== '25s') {
    throw new Error('Database did not accept the requested time bounds')
  }
  if (rows[0]?.ledger) {
    const result = await payload.db.pool.query('SELECT name, batch FROM public.payload_migrations')
    if (result.rows.some(({batch}) => batch === -1)) throw new Error('Refusing to apply on a development-push database')
    const names = new Set(result.rows.map(({name}) => name))
    mark('ledger_read_done', 'pending=' + migrations.filter(({name}) => !names.has(name)).length)
  } else {
    mark('ledger_read_done', 'fresh=true')
  }
  mark('native_forward_runner_started')
  const instrumented = migrations.map(({name, up}) => ({
    name,
    async down(): Promise<void> { throw new Error('Forward migrations only') },
    async up(args: unknown) {
      mark('sql_started', name)
      try {
        await up(args as Parameters<typeof up>[0])
        mark('sql_finished', name)
      } catch (error) {
        mark('sql_failed', `${name} SQLSTATE=${sqlState(error)}`)
        throw error // The native runner rolls back, records no migration and exits nonzero.
      }
    },
  }))
  await payload.db.migrate({migrations: instrumented})
  mark('migrations_committed')
} catch (error) {
  console.error(`[migration] failed phase=${phase} SQLSTATE=${sqlState(error)}`)
  process.exitCode = 1
} finally {
  if (payload) {
    const pool = payload.db.pool
    await payload.destroy()
    await pool.end()
  }
}
