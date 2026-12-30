import type {Pool} from '../database/transaction.ts'
/** Redirects and query parameters are never payment authority. */
export async function masaPaymentStatus(db:Pick<Pool,'query'>,user: {id:number;role?:string;disabled?:boolean}|null|undefined) {
 if(!user || user.role!=='learner' || user.disabled)return {paid:false,courseId:null}
 const {rows:[row]}=await db.query(`SELECT c.id FROM courses c JOIN enrollments e ON e.course_id=c.id AND e.user_id=$1 AND e.revoked_at IS NULL
 JOIN payments p ON p.course_id=c.id AND p.user_id=e.user_id
 WHERE c.slug='masa-banishima' AND p.paid_at IS NOT NULL AND p.outcome IN ('enrolled','already_enrolled')
 AND p.provider='grow_make' AND p.approval_outcome='approved' LIMIT 1`,[user.id])
 return {paid:!!row,courseId:row?.id??null}
}
