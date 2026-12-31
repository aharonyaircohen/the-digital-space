import { processGrowPayment } from '../grow/intake.ts'
import { createHash } from 'node:crypto'
import { inTransaction, type Pool } from '../database/transaction.ts'
import { createEnrollStudent, externalIdKeys, studentSources, StudentInputError, validCourseId, type StudentInput } from '../students/enroll.ts'
import { studentRepository } from '../students/postgres.ts'

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}
const identifier = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z0-9][a-z0-9_.:-]{0,159}$/i.test(value)
const providerName = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,39}$/i.test(value)

function eventIdentity(value: unknown) {
  const data = object(value)
  const id = data?.externalEventId
  const provider = data?.provider
  return {
    id: identifier(id) && !id.toLowerCase().startsWith('invalid:') ? id : null,
    provider: providerName(provider) && !['grow','grow_make','payment_simulation'].includes(provider.toLowerCase()) ? provider.toLowerCase() : null,
  }
}

export function enrollmentInput(payload: unknown) {
  const data = object(payload)
  const invalid = () => new StudentInputError('invalid_payload')
  const {id, provider} = eventIdentity(data)
  if (!data || !id || !provider) throw invalid()
  const {email, name, phone, courseId, courseSlug, marketingConsent, externalIds, source} = data
  if (typeof email !== 'string' || typeof name !== 'string' ||
      (phone !== undefined && phone !== null && typeof phone !== 'string') ||
      (marketingConsent !== undefined && typeof marketingConsent !== 'boolean')) throw invalid()
  const slug = typeof courseSlug === 'string' ? courseSlug.trim().toLowerCase() : null
  if (courseId !== undefined ? typeof courseId !== 'number' || !validCourseId(courseId) || courseSlug !== undefined :
    !slug || slug.length > 100 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw invalid()
  const ids = object(externalIds)
  if (externalIds !== undefined && (!ids || Object.keys(ids).some(key => !externalIdKeys.includes(key as typeof externalIdKeys[number])))) throw invalid()
  if (source !== undefined && !studentSources.includes(source as StudentInput['source'])) throw invalid()
  const input: StudentInput = {email, name, phone, courseIds: [], marketingConsent,
    source: (source as StudentInput['source'] | undefined) ?? (provider === 'smoove' ? 'smoove_import' : provider === 'payment' ? 'payment_webhook' : 'other'),
    externalIds: ids as StudentInput['externalIds']}
  return {input, courseId: courseId as number | undefined, slug}
}

export async function processInbox(pool: Pool, id: number, {pendingOnly = false} = {}) {
  return inTransaction(pool, async db => {
    const {rows: [row]} = await db.query(`SELECT id,provider,payload FROM webhook_inbox WHERE id=$1
      AND (status='pending' OR (NOT $2 AND status='failed')) FOR UPDATE`, [id, pendingOnly])
    if (!row) return 'unchanged'
    if (row.provider === 'payment_simulation' || row.provider === 'grow_make') return 'unchanged'
    if (row.provider === 'grow') {
      if (!row.payload?.grow) return 'unchanged'
      return processGrowPayment(db,row)
    }
    await db.query('SAVEPOINT enroll')
    try {
      const {input, courseId, slug} = enrollmentInput(row.payload)
      const {rows: [course]} = await db.query<{id: number}>(courseId !== undefined
        ? 'SELECT id FROM courses WHERE id=$1 FOR KEY SHARE'
        : 'SELECT id FROM courses WHERE slug=$1 FOR SHARE', [courseId ?? slug])
      if (!course) throw new StudentInputError('unknown_course')
      await createEnrollStudent(studentRepository(db, true))({...input, courseIds: [course.id]}, {coursesVerified: true})
      await db.query("UPDATE webhook_inbox SET status='processed', error=NULL, processed_at=now(), updated_at=now() WHERE id=$1", [id])
      return 'processed'
    } catch (error) {
      if (!(error instanceof StudentInputError)) throw error
      await db.query('ROLLBACK TO SAVEPOINT enroll')
      const code = error.message === 'unknown_course' ? 'unknown_course' : 'invalid_payload'
      await db.query("UPDATE webhook_inbox SET status='failed', error=$2, processed_at=now(), updated_at=now() WHERE id=$1", [id, code])
      return 'failed'
    }
  })
}

export async function intakeWebhook(pool: Pool, body: Uint8Array) {
  const bytes = Buffer.from(body)
  let payload: unknown
  let serialized: string
  try {
    payload = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes))
    serialized = JSON.stringify(payload)
    // jsonb rejects escaped NULs and unpaired UTF-16 surrogates.
    const escapes = /(?<!\\)(?:\\\\)*\\u(?:0000|d[89a-f][0-9a-f]{2})/i
    if (escapes.test(serialized)) throw new Error('Unsupported JSON encoding')
  } catch {
    payload = {invalidBodyBase64: bytes.toString('base64')}
    serialized = JSON.stringify(payload)
  }
  const identity = eventIdentity(payload)
  const provider = identity.provider ?? 'unknown'
  const {id} = identity
  const externalId = id ?? 'invalid:' + createHash('sha256').update(body).digest('hex')
  const {rows: [row]} = await pool.query<{id: number}>(`
    INSERT INTO webhook_inbox(provider,external_event_id,payload)
    VALUES($1,$2,$3) ON CONFLICT (provider,external_event_id) DO NOTHING RETURNING id`,
  [provider, externalId, serialized])
  if (row) {
    const result = await processInbox(pool, row.id, {pendingOnly: true})
    return result === 'unchanged' ? 'duplicate' : result
  }
  const {rows: [existing]} = await pool.query<{id: number; status: string}>(
    'SELECT id,status FROM webhook_inbox WHERE provider=$1 AND external_event_id=$2', [provider, externalId],
  )
  if (existing?.status === 'pending') {
    const result = await processInbox(pool, existing.id, {pendingOnly: true})
    if (result !== 'unchanged') return result
  }
  return 'duplicate'
}
