import {requireSurveyWritesOpen} from '../staging/survey-operations.mjs'
import {sql} from 'drizzle-orm'
import type {NodePgDatabase} from 'drizzle-orm/node-postgres'
import {APIError, type Access, type CollectionBeforeChangeHook, type CollectionBeforeValidateHook, type CollectionAfterChangeHook, type CollectionAfterReadHook, type PayloadRequest} from 'payload'
import {randomUUID} from 'node:crypto'
import {validQuestions, type Question} from './domain'

export const surveyAdmin: Access = async ({req}) => {
  if (!req.user) return false
  const result = await req.payload.db.pool.query("SELECT 1 FROM users WHERE id=$1 AND role='admin' AND NOT disabled", [req.user.id])
  return !!result.rowCount
}

// Hooks must use the lifted Payload transaction. A second pool connection would
// deadlock against the assignment trigger and could commit an orphan audit.
async function executor(req: PayloadRequest) {
      requireSurveyWritesOpen()
  const id = await req.transactionID
  const db = id ? req.payload.db.sessions?.[id]?.db as NodePgDatabase | undefined : undefined
  if (!db) throw new APIError('Survey authoring requires a transaction', 503)
  await db.execute(sql`SET LOCAL lock_timeout='8s'`)
  await db.execute(sql`SET LOCAL statement_timeout='30s'`)
  await db.execute(sql`SELECT pg_advisory_xact_lock(724021,2)`)
  const active = await db.execute(sql`SELECT id FROM users WHERE id=${req.user?.id ?? 0} AND role='admin' AND NOT disabled FOR SHARE`)
  if (!active.rows.length) throw new APIError('Forbidden', 403)
  return db
}
const relationId = (value: unknown): number => Number(typeof value === 'object' && value !== null && 'id' in value ? value.id : value)

// Keep required SQL metadata required in Payload's schema too. These temporary
// validation values are replaced under the transaction fence before persistence.
export const normalizeRevision: CollectionBeforeValidateHook = ({data, originalDoc}) => {
  if (!data) return data
  data.revision = originalDoc?.revision ?? 1
  data.rawQuestions = data.questions ?? originalDoc?.questions
  data.envelopeProvenance = 'authored'
  data.schemaHash = originalDoc?.schemaHash ?? 'pending-server-hash'
  return data
}

export const prepareRevision: CollectionBeforeChangeHook = async ({req, data, originalDoc, operation}) => {
  const db = await executor(req)
  if (originalDoc?.status === 'published') throw new APIError('Fork a published revision before editing', 409)
  const merged = {...originalDoc, ...data}
  const survey = relationId(merged.survey)
  if (operation === 'update' && survey !== relationId(originalDoc.survey)) throw new APIError('Immutable revision survey', 409)
  if (!validQuestions(merged.questions)) throw new APIError('Invalid questions', 400)
  const questions = (merged.questions as Question[]).map(q => ({...q, questionId: ('questionId' in q && typeof q.questionId === 'string' && q.questionId) || randomUUID()}))
  const ids = questions.map(q => q.questionId)
  if (new Set(ids).size !== ids.length) throw new APIError('Duplicate question identity', 400)
  data.questions = questions
  data.rawQuestions = questions
  data.envelopeProvenance = 'authored'
  if (operation === 'create') {
    const number = await db.execute(sql`SELECT COALESCE(max(revision),0)+1 AS n FROM survey_revisions WHERE survey_id=${survey}`)
    data.revision = Number(number.rows[0].n)
  } else data.revision = originalDoc.revision
  const definition = JSON.stringify([questions, {title: merged.title ?? null, intro: merged.intro ?? null, thanks: merged.thanks ?? null, submitLabel: merged.submitLabel ?? null}, 'authored'])
  const hash = await db.execute(sql`SELECT cms_survey_hash(${definition}::jsonb) AS hash`)
  data.schemaHash = hash.rows[0].hash
  data.publishedAt = merged.status === 'published' ? new Date().toISOString() : null
  data.publishedBy = merged.status === 'published' ? req.user!.id : null
  data.legacySnapshotKey = null
  return data
}

export const fenceAuthoring: CollectionBeforeChangeHook = async ({req, data, originalDoc, collection, operation}) => {
  const db = await executor(req)
  if (collection.slug === 'surveys') {
    if (operation === 'update' && data.slug !== undefined && data.slug !== originalDoc.slug) throw new APIError('Immutable survey slug',409)
    data.legacyIdentity = originalDoc?.legacyIdentity ?? null
    // Payload's latest draft can predate the SQL publication update; preserve
    // the authoritative pointer rather than copying a stale version snapshot.
    const current = operation === 'update' ? await db.execute(sql`SELECT current_revision_id FROM surveys WHERE id=${originalDoc.id} FOR UPDATE`) : null
    data.currentRevision = current?.rows[0]?.current_revision_id ?? null
  } else {
    if (operation === 'update') {
      for (const field of ['key','survey','targetType','course','lesson','standaloneSlug','stage']) {
        if (data[field] === undefined) continue
        const relation = ['survey','course','lesson'].includes(field)
        const before = relation ? relationId(originalDoc[field]) : originalDoc[field] ?? null
        const after = relation ? relationId(data[field]) : data[field] ?? null
        if (before !== after) throw new APIError('Immutable assignment placement; create a new assignment',409)
      }
    }
    data.legacySource = originalDoc?.legacySource ?? null
  }
  const archived = data.archivedAt === undefined ? originalDoc?.archivedAt : data.archivedAt
  data.archivedBy = archived ? (originalDoc?.archivedAt ? originalDoc.archivedBy : req.user!.id) : null
  return data
}
export const auditAuthoring: CollectionAfterChangeHook = async ({req, doc, previousDoc, collection, operation}) => {
  const db = await executor(req)
  if (collection.slug === 'survey-revisions' && doc.status === 'published') {
    await db.execute(sql`UPDATE surveys SET current_revision_id=${doc.id}, updated_at=now() WHERE id=${relationId(doc.survey)}`)
  }
  const revision = collection.slug === 'survey-revisions' ? doc.id : collection.slug === 'surveys' ? relationId(doc.currentRevision) : relationId(doc.revision)
  const oldRevision = previousDoc ? (collection.slug === 'survey-revisions' ? previousDoc.id : collection.slug === 'surveys' ? revision : relationId(previousDoc.revision)) : null
  const hashes = await db.execute(sql`SELECT id,schema_hash FROM survey_revisions WHERE id IN (${revision || 0},${oldRevision || 0})`)
  const hash = (id: number | null) => hashes.rows.find(row => Number(row.id) === id)?.schema_hash ?? null
  const proof = JSON.stringify({actor: req.user!.id, collection: collection.slug, id: doc.id, operation, status: doc.status ?? null,
    operationId: randomUUID(), oldRevision: oldRevision || null, newRevision: revision || null,
    oldHash: collection.slug === 'survey-revisions' ? previousDoc?.schemaHash ?? null : hash(oldRevision), newHash: hash(revision)})
  await db.execute(sql`INSERT INTO survey_migration_audit(operation,checkpoint,epoch,proof) SELECT 'admin-authoring',checkpoint,epoch,${proof}::jsonb FROM survey_migration_state WHERE id=1`)
  return doc
}

// The current publication pointer is operational state, independent of the
// older identity snapshot Payload may return to its draft editor.
export const projectCurrentRevision: CollectionAfterReadHook = async ({req,doc}) => {
  const transaction = await req.transactionID
  const db = transaction ? req.payload.db.sessions?.[transaction]?.db as NodePgDatabase | undefined : undefined
  const result = db
    ? await db.execute(sql`SELECT current_revision_id FROM surveys WHERE id=${doc.id}`)
    : await req.payload.db.pool.query('SELECT current_revision_id FROM surveys WHERE id=$1',[doc.id])
  const current = result.rows[0]?.current_revision_id
  if (current !== undefined && relationId(doc.currentRevision) !== Number(current)) doc.currentRevision = current
  return doc
}
