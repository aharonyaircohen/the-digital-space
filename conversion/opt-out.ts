import {lockSuppressionAddressSql} from '../emails/normalize-address.ts'
import {createHmac,timingSafeEqual} from 'node:crypto'
import type {Pool} from '../database/transaction.ts'
import {transaction,journal} from './store.ts'
import {fail} from './policy.ts'
const signature=(secret:string,entryId:number,courseId:number)=>createHmac('sha256',secret).update(`waitlist-opt-out:${entryId}:${courseId}`).digest('base64url')
export function optOutUrl(origin:string,secret:string,entryId:number,courseId:number) {
 if(secret.length<32)fail('link_secret_required',503)
 const u=new URL('/waitlist/opt-out',origin)
 u.searchParams.set('entry',String(entryId));u.searchParams.set('course',String(courseId));u.searchParams.set('signature',signature(secret,entryId,courseId));return u.href
}
export function verifyOptOut(params:URLSearchParams,secret:string) {
 const entryId=Number(params.get('entry')),courseId=Number(params.get('course')),given=Buffer.from(params.get('signature')||'')
 if(secret.length<32||!Number.isSafeInteger(entryId)||entryId<1||!Number.isSafeInteger(courseId)||courseId<1)return null
 const expected=Buffer.from(signature(secret,entryId,courseId))
 return given.length===expected.length&&timingSafeEqual(given,expected)?{entryId,courseId}:null
}
export async function applyOptOut(pool:Pool,input:{entryId:number;courseId:number}) {
 return transaction(pool,async db=>{
  const {rows:[address]}=await db.query('SELECT email_normalized FROM course_waitlist_entries WHERE id=$1 AND course_id=$2',[input.entryId,input.courseId])
  if(!address)fail('unavailable',404)
  await db.query(lockSuppressionAddressSql,[address.email_normalized])
  await db.query('SELECT id FROM registration_offerings WHERE course_id=$1 FOR UPDATE',[input.courseId])
  await db.query('SELECT id FROM waitlist_invitations WHERE entry_id=$1 ORDER BY id FOR UPDATE',[input.entryId])
  const {rows:[e]}=await db.query('SELECT * FROM course_waitlist_entries WHERE id=$1 AND course_id=$2 FOR UPDATE',[input.entryId,input.courseId])
  if(!e)fail('unavailable',404)
  // Conversion remains terminal; unsubscribe evidence is independent of enrollment access.
  if(e.unsubscribed_at)return
  await db.query("UPDATE course_waitlist_entries SET status=CASE WHEN status='converted' THEN status ELSE 'unsubscribed' END,unsubscribed_at=now(),status_changed_at=now(),revision=revision+1,updated_at=now() WHERE id=$1",[e.id])
  await db.query("UPDATE waitlist_invitations SET status='cancelled',updated_at=now() WHERE entry_id=$1 AND status IN ('prepared','active','redeeming')",[e.id])
  await journal(db,null,'waitlist_opt_out','signed_opt_out',{entryId:e.id,courseId:e.course_id})
 })
}
