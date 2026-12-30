import {requirePaymentSimulation} from '../simulation/config.ts'
import {verifySimulationReceipt,type SimulationReceiptContext} from '../simulation/verification.ts'
import {verifyOfferingReceipt} from '../offering/verification.ts'
import { inTransaction, type Connection, type Pool } from '../database/transaction.ts'
import { createEnrollStudent, StudentInputError } from '../students/enroll.ts'
import { studentRepository } from '../students/postgres.ts'
import { readGrowConfig } from './config.ts'
import { approvalDataForStorage, growEmail, growNotification, growText, parseGrowBody, type GrowReceipt } from './notification.ts'
import { growHash, matchesGrowHash, validGrowToken } from './token.ts'

type PaymentRow = {id:number; course_id:number|null; user_id:number|null; login_email:string|null; approve_status:string; outcome:string}
type InboxRow = {id:number; payload:{courseId:number; receivedAt:string; grow:GrowReceipt}}
const reviewable = (outcome: string) => outcome === 'needs_review' || outcome === 'failed'

export async function growCourseByToken(db: Pick<Pool,'query'>, token: string, lock = false) {
  if (!validGrowToken(token)) return null
  const {rows: [row]} = await db.query<{id:number; grow_webhook_token_hash:string}>(
    'SELECT id,grow_webhook_token_hash FROM courses WHERE grow_webhook_token_hash=$1' + (lock ? ' FOR SHARE' : ''), [growHash(token)],
  )
  return matchesGrowHash(token, row?.grow_webhook_token_hash) ? row.id : null
}

export async function processGrowPayment(db: Connection, inbox: InboxRow, approval?: Record<string,string> | null,
  correction?: {courseId?:number; loginEmail?:string}, simulation?:SimulationReceiptContext) {
  if (simulation) requirePaymentSimulation()
  const stored = inbox.payload
  const {rows: [previous]} = await db.query<PaymentRow>(
    'SELECT id,course_id,user_id,login_email,approve_status,outcome FROM payments WHERE inbox_id=$1 FOR UPDATE', [inbox.id])
  if (previous && !reviewable(previous.outcome)) return 'duplicate'
  if (previous?.user_id && ((correction?.courseId && correction.courseId !== previous.course_id) ||
      (correction?.loginEmail && correction.loginEmail !== previous.login_email))) return 'invalid'
  const courseId = correction?.courseId ?? previous?.course_id ?? stored.courseId
  const raw = stored.grow
  const {rows: [linked]} = previous?.user_id
    ? await db.query<{email:string;disabled:boolean}>("SELECT email,disabled FROM users WHERE id=$1 AND role='learner' FOR UPDATE", [previous.user_id])
    : {rows: []}
  const receipt: GrowReceipt = {...raw, loginEmail: correction?.loginEmail ?? linked?.email ?? previous?.login_email ?? raw.loginEmail}
  const {rows: [course]} = await db.query<{id:number; expected_sum:string|null; page_id:string|null}>(
    'SELECT id,grow_expected_sum AS expected_sum,grow_page_id AS page_id FROM courses WHERE id=$1 FOR SHARE', [courseId])
  let userId = previous?.user_id ?? null
  let outcome = 'failed'
  let reason: string | null = 'invalid_body'
  let verification: Awaited<ReturnType<typeof verifyOfferingReceipt>> | undefined
  if (receipt.transaction) {
    if (!receipt.paid) {
      outcome = 'not_paid'
      reason = null
    } else {
      verification = simulation ? await verifySimulationReceipt(db,inbox.id,courseId,receipt,stored.receivedAt,simulation) : await verifyOfferingReceipt(db,courseId,receipt,stored.receivedAt)
      reason = verification.reason
      if ('email' in verification && verification.email) receipt.loginEmail=verification.email
      outcome = 'needs_review'
      if (!reason && linked) {
        outcome = linked.disabled ? 'needs_review' : 'already_enrolled'
        reason = linked.disabled ? 'learner_disabled' : null
      } else if (!reason && receipt.loginEmail && course) {
        await db.query('SAVEPOINT grow_enrollment')
        try {
          const repository = studentRepository(db, true)
          const existing = await repository.findByEmail(receipt.loginEmail)
          if (existing && existing.role !== 'learner') {
            outcome = 'failed'
            reason = 'admin_email'
          } else {
            const name = receipt.payerName ?? existing?.name
            if (!name) throw new StudentInputError('invalid name')
            // Public form/coupon/Grow/login evidence never promotes users.marketingConsent;
            // the account flag changes only through an explicit action by the signed-in user.
            const result = await createEnrollStudent(repository)({
              email:receipt.loginEmail, name, ...(receipt.payerPhone ? {phone:receipt.payerPhone} : {}),
              source:'payment_webhook',courseIds:[course.id],
            }, {coursesVerified:true})
            userId = result.studentId
            outcome = existing?.disabled ? 'needs_review' : result.addedCourseIds.length ? 'enrolled' : 'already_enrolled'
            reason = existing?.disabled ? 'learner_disabled' : null
          }
          await db.query('RELEASE SAVEPOINT grow_enrollment')
        } catch (error) {
          if (!(error instanceof StudentInputError)) throw error
          await db.query('ROLLBACK TO SAVEPOINT grow_enrollment')
          outcome = 'failed'
          reason = 'invalid_learner'
        }
      }
    }
  }
  const queue = !simulation && !previous && !!approval && !!readGrowConfig().approval
  const approvalStatus = previous?.approve_status ?? (queue ? 'queued' : 'not_configured')
  const values = [inbox.id,receipt.transaction,receipt.asmachta,receipt.statusCode,receipt.statusText,
    receipt.sum,receipt.paymentsNum,receipt.allPaymentsNum,receipt.paymentType,receipt.transactionTypeId,
    receipt.payerName,receipt.payerEmail,receipt.payerPhone,receipt.loginEmail,course?.id ?? null,
    userId,receipt.pageId,outcome,reason,approvalStatus,queue ? JSON.stringify(approvalDataForStorage(approval)) : null,
    receipt.paid ? stored.receivedAt : null]
  const {rows:[payment]} = await db.query<{id:number}>(`
    INSERT INTO payments(inbox_id,transaction_id,asmachta,status_code,status_text,sum,payments_num,all_payments_num,
      payment_type,transaction_type_id,payer_name,payer_email,payer_phone,login_email,course_id,user_id,page_id,
      outcome,review_reason,approve_status,approval_data,paid_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
    ON CONFLICT(inbox_id) DO UPDATE SET login_email=excluded.login_email,course_id=excluded.course_id,
      user_id=excluded.user_id,outcome=excluded.outcome,review_reason=excluded.review_reason,updated_at=now()
    RETURNING id`, values)
  if (simulation) await db.query("UPDATE payments SET provider='simulation' WHERE id=$1",[payment.id])
  if (verification) {
    await db.query(`UPDATE payments SET verification_version=$2,evaluated_price_minor=$3,policy_history_id=$4,checkout_intent_id=$5 WHERE id=$1`,
      [payment.id,verification.version,verification.priceMinor??null,verification.historyId??null,verification.intentId??null])
    if (verification.intentId) await db.query(`UPDATE checkout_intents SET status=$2,payment_id=$3 WHERE id=$1 AND status<>'paid'`,
      [verification.intentId, outcome==='enrolled'||outcome==='already_enrolled'?'paid':'review',payment.id])
  }
  if (queue) {
    await db.query(`INSERT INTO domain_events(type,user_id,course_id,idempotency_key,payload)
      VALUES('grow_approve_transaction',$1,$2,$3,$4) ON CONFLICT (idempotency_key) DO NOTHING`,
    [userId,course?.id ?? null,'grow-approve:' + receipt.transaction,JSON.stringify({paymentId:payment.id})])
  }
  const failed = outcome === 'failed'
  await db.query('UPDATE webhook_inbox SET status=$2,error=$3,processed_at=now(),updated_at=now() WHERE id=$1',
    [inbox.id,failed ? 'failed' : 'processed',failed ? reason : null])
  return failed ? 'failed' : outcome === 'not_paid' ? 'ignored_not_paid' : outcome === 'needs_review' ? 'needs_review' : 'processed'
}

export async function intakeGrow(pool: Pool, token: string, body: Uint8Array, contentType: string, oversized = false) {
  const parsed = oversized ? null : await parseGrowBody(body, contentType)
  const {receipt, approval} = growNotification(parsed)
  return inTransaction(pool, async db => {
    const courseId = await growCourseByToken(db, token, true)
    if (courseId === null) return 'not_found'
    const payload = {courseId,receivedAt:new Date().toISOString(),contentType:growText(contentType,256),grow:receipt}
    const key = receipt.eventId || 'invalid:' + growHash(body)
    const {rows:[row]} = await db.query<InboxRow>(`INSERT INTO webhook_inbox(provider,external_event_id,payload)
      VALUES('grow',$1,$2) ON CONFLICT (provider,external_event_id) DO NOTHING RETURNING id,payload`, [key,JSON.stringify(payload)])
    if (!row) return 'duplicate'
    return processGrowPayment(db,row,approval)
  })
}

export async function retryGrowPayment(pool: Pool, paymentId: number, correction?: {courseId?:number; loginEmail?:string}) {
  return inTransaction(pool, async db => {
    const {rows:[inbox]} = await db.query<InboxRow>(`SELECT i.id,i.payload FROM webhook_inbox i JOIN payments p ON p.inbox_id=i.id
      WHERE p.id=$1 AND p.provider<>'simulation' AND p.outcome IN ('needs_review','failed') FOR UPDATE OF i`, [paymentId])
    if (!inbox?.payload?.grow) return 'unchanged'
    if (correction?.loginEmail && !growEmail(correction.loginEmail)) return 'invalid'
    return processGrowPayment(db,inbox,null,correction)
  })
}
