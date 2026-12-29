// Narrow content repair; no records, schema, timestamps or unrelated notes change.
type Result = {rows: Record<string, unknown>[]; rowCount?: number | null}
type Client = {query: (sql: string, values?: unknown[]) => Promise<Result>; release?: () => void}
type Pool = Client & {connect: () => Promise<Client>}
type Options = {apply: boolean; env?: Readonly<Record<string, string | undefined>>}

export function guardWaterNoteMigration({apply, env = process.env}: Options) {
  if (!apply) return
  if (env.EMAIL_SENDING_ENABLED !== 'false' || env.WATER_NOTE_APPLY_CONFIRM !== 'tasks-110') throw Error('WATER_NOTE_CONFIRMATION_REQUIRED')
  if (['staging', 'production'].includes(env.APP_ENV || '')) return
  const url = new URL(env.DATABASE_URL || '')
  if (env.APP_ENV !== 'local' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw Error('WATER_NOTE_UNSAFE_ENVIRONMENT')
}

export async function migrateWaterStoryNote(pool: Pool, options: Options) {
  guardWaterNoteMigration(options)
  const {rows} = await pool.query(`SELECT s.id, s._parent_id, s.note
    FROM public.site_pages_sections s JOIN public.site_pages p ON p.id=s._parent_id
    WHERE p.path=$1 AND s.anchor=$2 AND s.type=$3 AND s.note IS NOT NULL
    ORDER BY s.id`, ['/water', 'water-story', 'richText'])
  const summary = {mode: options.apply ? 'apply' : 'dry-run', notesChanged: rows.length}
  if (!options.apply || !rows.length) return summary
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    for (const row of rows) {
      const result = await client.query(`UPDATE public.site_pages_sections s SET note=NULL
        FROM public.site_pages p WHERE p.id=s._parent_id AND p.path=$1
        AND s.anchor=$2 AND s.type=$3 AND s.id=$4 AND s._parent_id=$5 AND s.note=$6`,
      ['/water', 'water-story', 'richText', row.id, row._parent_id, row.note])
      if (result.rowCount !== 1) throw Error('WATER_NOTE_CONCURRENT_EDIT')
    }
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {client.release?.()}
  return summary
}
