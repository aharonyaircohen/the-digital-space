import {requireSurveyWritesOpen} from '../staging/survey-operations.mjs'
import {randomUUID} from 'node:crypto'
import {inTransaction, type Pool} from '../database/transaction'
import {surveyFence} from './phase2.mjs'

export async function forkRevision(pool: Pool, actor: number, revision: number) {
  requireSurveyWritesOpen()
  return inTransaction(pool, async db => {
    await db.query("SET LOCAL lock_timeout='8s'")
    await db.query("SET LOCAL statement_timeout='30s'")
    await db.query(surveyFence)
    if (!(await db.query("SELECT 1 FROM users WHERE id=$1 AND role='admin' AND NOT disabled FOR SHARE", [actor])).rowCount) return null
    const {rows:[draft]} = await db.query(`INSERT INTO survey_revisions(survey_id,revision,status,title,intro,thanks,submit_label,questions,raw_questions,envelope_provenance,schema_hash)
      SELECT r.survey_id,(SELECT max(v.revision)+1 FROM survey_revisions v WHERE v.survey_id=r.survey_id),'draft',r.title,r.intro,r.thanks,r.submit_label,r.questions,r.raw_questions,'authored',r.schema_hash
      FROM survey_revisions r WHERE r.id=$1 RETURNING id`, [revision])
    if (!draft) return null
    await db.query(`INSERT INTO survey_migration_audit(operation,checkpoint,epoch,proof)
      SELECT 'revision-fork',checkpoint,epoch,jsonb_build_object('actor',$1::int,'source',$2::int,'draft',$3::int,'operationId',$4::text,'oldRevision',$2::int,'newRevision',$3::int,'oldHash',(SELECT schema_hash FROM survey_revisions WHERE id=$2),'newHash',(SELECT schema_hash FROM survey_revisions WHERE id=$3)) FROM survey_migration_state WHERE id=1`, [actor, revision, draft.id, randomUUID()])
    return draft.id as number
  })
}
