import {z} from 'zod'
import type {Connection} from '../database/transaction.ts'
import type {Reconciliation} from './store.ts'
const nonempty=z.string().trim().min(1).max(500)
export const reconciliationManifest=z.object({
  courseId:z.number().int().positive().max(2147483647), actor:nonempty, approvalReference:nonempty,
  hashes:z.object({verification:z.string().regex(/^[a-f0-9]{64}$/),landing:z.string().regex(/^[a-f0-9]{64}$/),journey:z.string().regex(/^[a-f0-9]{64}$/)}).strict(),
  priceMinor:z.number().int().min(1).max(9999999999),growPageId:nonempty.nullable(),
  growPageUrl:z.url().max(2000).refine(v=>{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password}),
  effectiveConfig:z.record(z.string(),z.unknown()).refine(v=>Object.keys(v).length>0).nullable(),
  policy:z.enum(['intentRequired','legacyGrandfathered']),
}).strict().superRefine((data,ctx)=>{
  if(data.policy!=='legacyGrandfathered') {
    if(data.growPageId===null)ctx.addIssue({code:'custom',path:['growPageId'],message:'Page ID required for intentRequired'})
    if(data.effectiveConfig===null)ctx.addIssue({code:'custom',path:['effectiveConfig'],message:'Effective config required for intentRequired'})
  }
})
/** Server-only immutable evidence. Preparing/approving manifests is a separate review process. */
export async function approvedManifest(db:Connection, courseId:number, lock=false) {
  const {rows:[row]}=await db.query('SELECT id,manifest FROM offering_approved_manifests WHERE course_id=$1'+(lock?' FOR SHARE':''),[courseId])
  if (!row) return null
  const parsed=reconciliationManifest.safeParse(row.manifest)
  if (!parsed.success || parsed.data.courseId!==courseId) return null
  return {id:String(row.id),manifest:parsed.data as Reconciliation}
}
