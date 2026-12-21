import type {Pool} from '../database/transaction.ts'
import {inTransaction} from '../database/transaction.ts'
import {parsePostgresUrl} from '../deployment/migration-urls.mjs'
import {backfillInTransaction, cutoverInTransaction, guardCutoverCatalog, parity, surveyFence} from '../surveys/phase2.mjs'
import {verifyOperationsManifest, requireFreshManifest, deadlineConnection} from './survey-operations.mjs'
import {seedSurveyFixtureInTransaction, surveyFixtureAllowed, requireSurveyFixtureLearner} from './survey-fixture.ts'

type Environment = Readonly<Record<string, string | undefined>>
const stagingDatabase = 'course_hub_private_preview_db'
const batchSize = 100

export function surveyReconciliationAllowed(env: Environment = process.env) {
  if (!surveyFixtureAllowed(env) || env.CMS_SURVEY_QA_RECONCILE_ENABLED !== 'true') return false
  try {
    const identity = parsePostgresUrl(env.DATABASE_URL, 'DATABASE_URL')
    return identity.database === stagingDatabase && identity.port === '5432'
  } catch { return false }
}

/** Bounded, explicit staging operation. Never promotes migration credentials. */
export async function reconcileStagingSurveys(pool: Pool, admin: number, env: Environment = process.env, envelope?: unknown) {
  if (!surveyReconciliationAllowed(env)) throw new Error('Staging reconciliation disabled')
  const manifest = await verifyOperationsManifest(envelope, env)
  const deadline = Math.min(Date.now() + 20000, manifest.expiresAt)
  const fresh = () => { requireFreshManifest(manifest); if (Date.now() >= deadline) throw new Error('Operation deadline') }
  return inTransaction(pool, async connection => {
    const db = deadlineConnection(connection, deadline, fresh)
    await db.query("SET LOCAL lock_timeout='3s'")
    await db.query("SET LOCAL statement_timeout='15s'")
    await db.query("SET LOCAL idle_in_transaction_session_timeout='20s'")
    await db.query(surveyFence)
    const {rows:[identity]} = await db.query('SELECT current_database() AS database')
    if (identity?.database !== stagingDatabase) throw new Error('Staging database identity mismatch')
    const active = await db.query("SELECT id FROM users WHERE id=$1 AND role='admin' AND NOT disabled FOR SHARE", [admin])
    if (!active.rowCount) throw new Error('Forbidden')
    // Reject a misconfigured learner before response locks, backfill or cutover DDL.
    await requireSurveyFixtureLearner(db, env)
    await db.query('LOCK TABLE public.survey_responses IN ACCESS EXCLUSIVE MODE')
    fresh()
    await guardCutoverCatalog(db)
    const {rows:[state]} = await db.query('SELECT mode,epoch FROM survey_migration_state WHERE id=1 FOR UPDATE')
    const {rows:[history]} = await db.query("SELECT proof->'authorization' AS authorization FROM survey_migration_audit WHERE operation='cutover' ORDER BY id DESC LIMIT 1")
    const initial = state?.mode === 'legacy' && Number(state.epoch) === manifest.expectedEpoch && !history
    const retry = state?.mode === 'independent' && Number(state.epoch) === 1 && history?.authorization?.operationId === manifest.operationId
      && history.authorization.evidenceHash === manifest.evidenceHash
    if (!initial && !retry) throw new Error('Unexpected cutover state')
    const {rows:[size]} = await db.query(`SELECT (SELECT count(*)::int FROM courses) AS courses,
      (SELECT count(*)::int FROM survey_responses WHERE assignment_id IS NULL) AS pending`)
    if (size.courses > batchSize || size.pending > batchSize) throw new Error('Staging reconciliation limit exceeded')
    const original = await parity(db)
    await backfillInTransaction(db, {batchSize})
    if (!(await backfillInTransaction(db, {batchSize})).done) throw new Error('Backfill incomplete')
    if (initial) {
      fresh()
      await cutoverInTransaction(db, {batchSize, authorization:manifest})
    }
    const fixture = await seedSurveyFixtureInTransaction(db, admin, env)
    // New synthetic courses also receive the established compatibility placements.
    await backfillInTransaction(db, {batchSize})
    if (!(await backfillInTransaction(db, {batchSize})).done) throw new Error('Backfill incomplete')
    const proof = await parity(db)
    if (proof.changed || proof.unmatched || proof.responses !== proof.evidence || proof.responses !== original.responses) {
      throw new Error('Survey parity failed')
    }
    fresh()
    return {parity:proof, ...fixture}
  })
}
