import type {Pool} from '../database/transaction.ts'
export type MasaReturnState = 'paid' | 'pending' | 'review' | 'failed'
/** Redirects and query parameters are never payment authority. Review evidence
 * wins over expiry: an uncertain or mismatched charge needs reconciliation. */
export async function masaPaymentStatus(db:Pick<Pool,'query'>,user: {id:number;role?:string;disabled?:boolean}|null|undefined) {
 if(!user || user.role!=='learner' || user.disabled)return {state:'pending' as MasaReturnState,paid:false,courseId:null}
 const {rows:[row]}=await db.query(`WITH paid AS (
 SELECT c.id FROM courses c JOIN enrollments e ON e.course_id=c.id AND e.user_id=$1 AND e.revoked_at IS NULL
 JOIN payments p ON p.course_id=c.id AND p.user_id=e.user_id
 WHERE c.slug='masa-banishima' AND p.paid_at IS NOT NULL AND p.refunded_at IS NULL AND p.outcome IN ('enrolled','already_enrolled')
 AND p.provider='grow_make' AND p.approval_outcome='approved' LIMIT 1
 ), latest AS (
 SELECT i.*,cc.status conversion_status,wi.status invitation_status,o.state offering_state,
 p.paid_at,p.refunded_at,p.outcome,p.approval_outcome,p.grow_make_review_reason
 FROM checkout_intents i JOIN courses c ON c.id=i.course_id
 LEFT JOIN payments p ON p.id=(SELECT max(receipt.id) FROM payments receipt WHERE receipt.checkout_intent_id=i.id AND receipt.provider='grow_make')
 LEFT JOIN conversion_checkouts cc ON cc.id=i.id
 LEFT JOIN waitlist_invitations wi ON wi.id=cc.invitation_id
 LEFT JOIN registration_offerings o ON o.id=cc.offering_id
 WHERE c.slug='masa-banishima' AND i.provider='grow_make' AND i.learner_id=$1
 ORDER BY i.created_at DESC,i.id DESC LIMIT 1
 ) SELECT (SELECT id FROM paid) id, CASE
 WHEN EXISTS(SELECT 1 FROM paid) THEN 'paid'
 WHEN EXISTS(SELECT 1 FROM latest WHERE status='review' OR conversion_status='exception'
 OR refunded_at IS NOT NULL OR outcome IN ('needs_review','failed') OR grow_make_review_reason IS NOT NULL OR approval_outcome='failed') THEN 'review'
 WHEN EXISTS(SELECT 1 FROM latest WHERE paid_at IS NULL AND
 (status='expired' OR expires_at<=clock_timestamp() OR conversion_status='failed'
 OR invitation_status IN ('expired','cancelled') OR offering_state IN ('closed','archived'))) THEN 'failed'
 ELSE 'pending' END state`,[user.id])
 const state:MasaReturnState=row?.state??'pending'
 return {state,paid:state==='paid',courseId:state==='paid'?row.id:null}
}
