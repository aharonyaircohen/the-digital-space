import {APIError} from 'payload'
import {inTransaction, type Pool, type Connection} from '../database/transaction'
import {encodeStudentCsv} from '../students/csv'

export type ReportFilter = {survey?: number; revision?: number; assignment?: number; course?: number; lesson?: number; response?: number; stage?: string; from?: string; to?: string; preview?: boolean}
export function reportFilter(params: URLSearchParams): ReportFilter {
  const filter: ReportFilter = {}
  for (const key of ['survey','revision','assignment','course','lesson','response'] as const) {
    if (!params.has(key)) continue
    const value = Number(params.get(key))
    if (!Number.isSafeInteger(value) || value < 1) throw new APIError('Invalid filter',400)
    filter[key] = value
  }
  if (params.has('stage')) {
    if (!['before','after','custom'].includes(params.get('stage')!)) throw new APIError('Invalid stage',400)
    filter.stage=params.get('stage')!
  }
  for (const key of ['from','to'] as const) if (params.has(key)) {
    const value=params.get(key)!
    if (!Number.isFinite(Date.parse(value))) throw new APIError('Invalid date',400)
    filter[key]=new Date(value).toISOString()
  }
  if (params.has('preview')) {
    if (!['true','false'].includes(params.get('preview')!)) throw new APIError('Invalid preview',400)
    filter.preview=params.get('preview')==='true'
  }
  return filter
}
async function active(db: Connection, actor: number) {
  if (!(await db.query("SELECT 1 FROM users WHERE id=$1 AND role='admin' AND NOT disabled FOR SHARE",[actor])).rowCount) throw new APIError('Forbidden',403)
}
export async function reportPage(pool: Pool, actor: number, filter: ReportFilter, cursor=0, ceiling=2147483647) {
  return inTransaction(pool, async db => {
    await db.query("SET LOCAL statement_timeout='15s'")
    await active(db,actor)
    const args: unknown[]=[cursor,ceiling]
    const where=['r.id>$1','r.id<=$2',"u.role='learner'"]
    const columns={survey:'v.survey_id', revision:'r.revision_id',assignment:'r.assignment_id',course:'r.course_id',lesson:"(r.context_snapshot->>'lesson')::integer",response:'r.id',stage:'r.stage',from:'r.created_at',to:'r.created_at'}
    for (const key of Object.keys(columns) as (keyof typeof columns)[]) {
      if (filter[key] === undefined) continue
      args.push(filter[key]); where.push(`${columns[key]}${key==='from'?'>=':key==='to'?'<=':'='}$${args.length}`)
    }
    if (filter.preview === undefined) where.push('NOT r.preview','NOT u.test_user')
    else {args.push(filter.preview);where.push(`r.preview=$${args.length}`)}
    // Existing course eligibility: answer evidence or active enrollment; a
    // former enrollee's skip alone never makes that learner report-eligible.
    where.push(`(r.course_id IS NULL OR r.answers IS NOT NULL OR EXISTS(SELECT 1 FROM enrollments e WHERE e.user_id=u.id AND e.course_id=r.course_id AND e.revoked_at IS NULL))`)
    const {rows}=await db.query(`SELECT r.id,r.user_id,u.name,u.email,r.assignment_id,r.revision_id,r.definition_hash,r.context_snapshot,r.created_at,r.submitted_at,r.status,r.answers,v.questions,r.preview
      FROM survey_responses r JOIN users u ON u.id=r.user_id JOIN survey_revisions v ON v.id=r.revision_id
      WHERE ${where.join(' AND ')} ORDER BY r.id LIMIT 200`,args)
    return {rows, next: rows.length===200 ? Number(rows.at(-1)!.id) : null}
  })
}
async function exportAudit(pool: Pool, actor: number, filter: ReportFilter, count: number, state: string) {
  await pool.query(`INSERT INTO survey_migration_audit(operation,checkpoint,epoch,proof) SELECT 'response-export',checkpoint,epoch,$1::jsonb FROM survey_migration_state WHERE id=1`,[JSON.stringify({actor,filter,count,state})])
}
export async function exportResponses(pool: Pool, actor: number, filter: ReportFilter) {
  // Authorize before headers; cap total rows and each query, and fix a ceiling
  // so concurrent inserts cannot make an export unbounded.
  const first=await reportPage(pool,actor,filter)
  const ceiling=Number((await pool.query('SELECT COALESCE(max(id),0) AS id FROM survey_responses')).rows[0].id)
  await exportAudit(pool,actor,filter,0,'started')
  let page=first, count=0, header=true, finished=false
  const encoder=new TextEncoder()
  const columns=['responseId','assignmentId','revisionId','schemaHash','context','createdAt','submittedAt','status','userId','name','email','questionId','comparisonKey','label','answer']
  const stream=new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        if (finished) return
        // Recheck active admin for every page, including the first stream pull.
        await inTransaction(pool,db=>active(db,actor))
        if (finished) return
        const values=[]
        for (const row of page.rows) {
          for (const [index,q] of (row.questions as {questionId:string;comparisonKey?:string;label:string}[]).entries()) {
            values.push([row.id,row.assignment_id,row.revision_id,row.definition_hash,JSON.stringify(row.context_snapshot),row.created_at?.toISOString(),row.submitted_at?.toISOString(),row.status,row.user_id,row.name,row.email,q.questionId,q.comparisonKey,q.label,row.answers?.[index]])
          }
        }
        const csv=encodeStudentCsv(header?columns:[],values)
        controller.enqueue(encoder.encode(header?csv:csv.slice(3))) // remove BOM and empty header CRLF on later pages
        header=false; count+=page.rows.length
        if (!page.next || count>=10000) {
          await exportAudit(pool,actor,filter,count,page.next?'bounded':'completed')
          finished=true;controller.close()
        } else page=await reportPage(pool,actor,filter,page.next,ceiling)
      } catch {
        if (!finished) {finished=true; await exportAudit(pool,actor,filter,count,'failed')}
        controller.error(new Error('Export failed'))
      }
    },
    async cancel() {if (!finished) {finished=true;await exportAudit(pool,actor,filter,count,'cancelled')}},
  })
  return stream
}
