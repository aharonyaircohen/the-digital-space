import {pathToFileURL} from 'node:url'
import {getPayload} from 'payload'
import config from '@payload-config'
import {hasLexicalGuillemets, migrateLexicalGuillemets} from '../shared/emphasis-lexical.ts'

// Self-guarding allowlist: Lexical text data only. No schema, drop or delete.
const ALLOWED_FIELD = Object.freeze({collection: 'lessons', table: 'lessons', column: 'body', field: 'body'})

type QueryResult = {rows: Record<string, unknown>[]; rowCount?: number | null}
type Queryable = {query: (sql: string, params?: unknown[]) => Promise<QueryResult>; release?: () => void}
type PoolLike = Queryable & {connect: () => Promise<Queryable>}
export type MigrationOptions = {
  apply: boolean
  env?: Readonly<Record<string, string | undefined>>
  log?: (entry: Record<string, unknown>) => void
}

function guardEnvironment(options: MigrationOptions): void {
  if (!options.apply) return
  const env = options.env ?? process.env
  if (env.APP_ENV === 'production') throw new Error('GUILLEMETS_MIGRATION_PRODUCTION_BLOCKED')
  if (env.APP_ENV === 'staging') return
  try {
    const database = new URL(env.DATABASE_URL || '')
    const isLoopback = ['127.0.0.1', 'localhost', '::1'].includes(database.hostname)
    if (env.APP_ENV !== 'local' || !isLoopback) throw new Error('GUILLEMETS_MIGRATION_ENVIRONMENT_UNSAFE')
  } catch (error) {
    if (error instanceof Error && error.message === 'GUILLEMETS_MIGRATION_ENVIRONMENT_UNSAFE') throw error
    throw new Error('GUILLEMETS_MIGRATION_ENVIRONMENT_UNSAFE')
  }
}

export async function migrateGuillemetsEmphasis(pool: PoolLike, options: MigrationOptions) {
  guardEnvironment(options)
  const log = options.log ?? (entry => console.log(JSON.stringify(entry)))
  const {table, column, collection, field} = ALLOWED_FIELD
  const schema = await pool.query(
    `SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 AND column_name=$2 AND data_type='jsonb'`,
    [table, column],
  )
  if (schema.rows.length !== 1) throw new Error('GUILLEMETS_MIGRATION_FIELD_NOT_ALLOWED')

  // One row snapshot per document; body JSONB never leaves this function except
  // as a guarded update inside the same transaction.
  const {rows} = await pool.query(`SELECT id, updated_at, ${column} FROM public.${table} ORDER BY id`)
  const summary = {mode: options.apply ? 'apply' : 'dry-run', collection, field,
    documentsScanned: rows.length, documentsChanged: 0, pairs: 0, unmatchedOpen: 0,
    unmatchedClose: 0, guillemetsRemoved: 0, textNodesChanged: 0, conflicts: 0}
  const changed: {id: number; updatedAt: unknown; original: string; next: unknown}[] = []

  for (const row of rows) {
    if (!hasLexicalGuillemets(row[column])) continue
    const {body, counts} = migrateLexicalGuillemets(row[column])
    if (!counts.guillemetsRemoved) continue
    summary.documentsChanged += 1
    summary.pairs += counts.pairs
    summary.unmatchedOpen += counts.unmatchedOpen
    summary.unmatchedClose += counts.unmatchedClose
    summary.guillemetsRemoved += counts.guillemetsRemoved
    summary.textNodesChanged += counts.textNodesChanged
    log({documentId: row.id, ...counts, mode: summary.mode})
    changed.push({id: Number(row.id), updatedAt: row.updated_at, original: JSON.stringify(row[column]), next: body})
  }

  if (options.apply && changed.length) {
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      for (const item of changed) {
        // Optimistic guard: concurrent edits change updated_at or body, so the
        // update affects exactly one row or the whole transaction rolls back.
        const updated = await client.query(
          `UPDATE public.${table} SET ${column}=$1::jsonb
            WHERE id=$2 AND updated_at=$3 AND ${column}=$4::jsonb`,
          [JSON.stringify(item.next), item.id, item.updatedAt, item.original],
        )
        if (updated.rowCount !== 1) {
          await client.query('ROLLBACK')
          throw new Error('GUILLEMETS_MIGRATION_CONCURRENT_EDIT')
        }
      }
      await client.query('COMMIT')
    } catch (error) {
      try { await client.query('ROLLBACK') } catch { /* already rolled back */ }
      throw error
    } finally {
      client.release?.()
    }
  }
  log({summary})
  return summary
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const apply = process.argv.includes('--apply')
  if (process.argv.some(arg => arg.startsWith('-') && arg !== '--apply')) {
    throw new Error('USE_ONLY_EXPLICIT_APPLY_FLAG')
  }
  const payload = await getPayload({config})
  try {
    await migrateGuillemetsEmphasis(payload.db.pool as unknown as PoolLike, {apply})
  } finally {
    await payload.destroy()
  }
}
