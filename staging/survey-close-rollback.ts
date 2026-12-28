import {inTransaction, type Pool} from '../database/transaction.ts'
import {parity, surveyFence} from '../surveys/phase2.mjs'
import {requireSurveyWritesOpen, stagingIdentity, surveyStagingAllowed} from './survey-operations.mjs'

/** Explicit staging operation; never invoked by startup, migration or authoring. */
export async function closeStagingSurveyRollback(pool: Pool, actor: number) {
  if (!surveyStagingAllowed()) throw new Error('Staging operation disabled')
  requireSurveyWritesOpen()
  return inTransaction(pool, async db => {
    await db.query("SET LOCAL lock_timeout='3s'")
    await db.query("SET LOCAL statement_timeout='15s'")
    await db.query(surveyFence)
    requireSurveyWritesOpen()
    const {rows:[identity]} = await db.query('SELECT current_database() AS database')
    if (identity?.database !== stagingIdentity.database) throw new Error('Staging database identity mismatch')
    const active = await db.query("SELECT id FROM users WHERE id=$1 AND role='admin' AND NOT disabled FOR SHARE", [actor])
    if (!active.rowCount) throw new Error('Forbidden')
    const {rows:[state]} = await db.query('SELECT mode,epoch,rollback_allowed FROM survey_migration_state WHERE id=1 FOR UPDATE')
    if (state?.mode !== 'independent' || Number(state.epoch) < 1) throw new Error('Unexpected survey migration state')
    const proof = await parity(db)
    if (proof.changed || proof.unmatched || proof.responses !== proof.evidence) throw new Error('Survey parity failed')
    if (!state.rollback_allowed) return {changed:false}
    await db.query('UPDATE survey_migration_state SET rollback_allowed=false WHERE id=1')
    await db.query(`INSERT INTO survey_migration_audit(operation,checkpoint,epoch,proof)
      SELECT 'staging-close-rollback',checkpoint,epoch,$1::jsonb FROM survey_migration_state WHERE id=1`,
    [JSON.stringify({actor, parity:proof})])
    return {changed:true}
  })
}
