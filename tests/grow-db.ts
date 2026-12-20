import {legacyOfferingFixture} from './legacy-offering-fixture.ts'
import assert from 'node:assert/strict'
import { getPayload } from 'payload'
import config from '../payload.config'
import { store } from '../auth/google-store'
import { changeLearnerEmail, refundPayment } from '../grow/admin'
import { readGrowConfig } from '../grow/config'
import { growCourseByToken, intakeGrow, retryGrowPayment } from '../grow/intake'
import { growHash, newGrowToken } from '../grow/token'
import { retryOutbox, workOutbox } from '../integrations/worker'
import { writeProgress } from '../progress/postgres'
import { enrollStudent } from '../students/postgres'

const payload = await getPayload({config})
const db = payload.db.pool
try {
  process.env.GROW_ENABLED = 'true'
  process.env.GROW_PAGE_CODE = 'synthetic-page'
  process.env.GROW_USER_ID = 'synthetic-user'
  const {approval} = readGrowConfig()
  const token = newGrowToken()
  const course = await legacyOfferingFixture({title:'Grow proof',growExpectedSum:5,growPageId:'fixture-page'})
  const lesson = await payload.create({collection:'lessons',data:{course:course.id,title:'Grow proof lesson',position:1,state:'published',
    youtubeUrl:'https://www.youtube.com/watch?v=dQw4w9WgXcQ'}})
  await payload.update({collection:'courses',id:course.id,data:{state:'published'}})
  await db.query('UPDATE courses SET grow_webhook_token_hash=$2 WHERE id=$1',[course.id,growHash(token)])
  const {rows:[admin]} = await db.query("SELECT id,email FROM users WHERE role='admin' ORDER BY id LIMIT 1")
  const notification = (id: string, email: string | null, override: object = {}) => Buffer.from(JSON.stringify({data:{
    transactionId:id,transactionToken:'fixture-token',asmachta:'fixture-reference',sum:'5.50',statusCode:'2',
    payerEmail:email,payerPhone:'050-0000000',fullName:'לומד לדוגמה',paymentsNum:'1',allPaymentsNum:'3',
    paymentLinkProcessId:'fixture-page',...override,
  }}))
  const buyer = 'grow-buyer@example.invalid'
  const send = (id: string, email: string|null, override?: object) => intakeGrow(db,token,notification(id,email,override),'application/json')
  const payment = async (id: string) => (await db.query('SELECT * FROM payments WHERE transaction_id=$1',[id])).rows[0]
  const outcomes = await Promise.all(Array.from({length:6},() => send('grow-first',buyer)))
  assert.equal(outcomes.filter(state => state === 'processed').length,1)
  assert.equal(outcomes.filter(state => state === 'duplicate').length,5)
  const first = await payment('grow-first')
  assert.equal(first.outcome,'enrolled')
  assert.equal(first.sum,'5.50')
  assert.equal(Number(first.all_payments_num),3)
  assert.equal(first.login_email,buyer)
  assert.equal(first.approve_status,'queued')
  assert.equal((await db.query('SELECT count(*)::int AS n FROM enrollments WHERE user_id=$1 AND course_id=$2',[first.user_id,course.id])).rows[0].n,1)
  assert.equal((await db.query("SELECT count(*)::int AS n FROM domain_events WHERE idempotency_key='grow-approve:grow-first'")).rows[0].n,1)
  const {rows:[{payload:receipt}]} = await db.query('SELECT payload FROM webhook_inbox WHERE id=$1',[first.inbox_id])
  assert.equal(JSON.stringify(receipt).includes('fixture-token'),false)
  assert.equal(await growCourseByToken(db,newGrowToken()),null)
  assert.equal(await intakeGrow(db,newGrowToken(),notification('grow-unknown',buyer),'application/json'),'not_found')
  assert.equal(await payment('grow-unknown'),undefined)

  const actor = {id:first.user_id,role:'learner' as const}
  assert.equal(await store(payload).canReadCourse(first.user_id,course.id),true)
  const lessonAccess = async () => (await payload.find({collection:'lessons',overrideAccess:false,
    user:{...(await payload.findByID({collection:'users',id:first.user_id})),collection:'users'},where:{id:{equals:lesson.id}}})).totalDocs
  assert.equal(await lessonAccess(),1)
  assert.equal((await writeProgress(db,actor,course.id,lesson.id,'complete'))?.status,'completed')
  assert.equal(await refundPayment(db,first.id,admin.id,true),true)
  assert.equal(await refundPayment(db,first.id,admin.id),false)
  assert.equal(await store(payload).canReadCourse(first.user_id,course.id),false)
  await assert.rejects(lessonAccess(), {status:403})
  assert.equal(await writeProgress(db,actor,course.id,lesson.id,'view'),null)
  assert.equal((await db.query('SELECT status FROM lesson_progress WHERE user_id=$1 AND lesson_id=$2',[first.user_id,lesson.id])).rows[0].status,'completed')
  assert.equal(await send('grow-repurchase',buyer),'processed')
  const repurchase = await payment('grow-repurchase')
  assert.equal(await refundPayment(db,repurchase.id,admin.id),true)
  assert.equal((await payment('grow-repurchase')).outcome,'refunded_access_kept')
  assert.equal(await store(payload).canReadCourse(first.user_id,course.id),true)

  const disabledEmail = 'grow-disabled@example.invalid'
  const disabled = await enrollStudent(db,{email:disabledEmail,name:'Disabled fixture',marketingConsent:true,source:'manual',courseIds:[],
    externalIds:{paymentCustomerId:'fixture-customer'}})
  assert.ok(disabled.studentId)
  await db.query("UPDATE users SET disabled=true,google_subject='fixture-bound' WHERE id=$1",[disabled.studentId])
  assert.equal(await send('grow-disabled',disabledEmail.toUpperCase()),'needs_review')
  const pending = await payment('grow-disabled')
  assert.equal(pending.review_reason,'learner_disabled')
  assert.equal(pending.user_id,disabled.studentId)
  const {rows:[unchanged]} = await db.query('SELECT email, role, disabled, google_subject, marketing_consent, external_ids_payment_customer_id FROM users WHERE id=$1',[disabled.studentId])
  assert.deepEqual(unchanged,{email:disabledEmail,role:'learner',disabled:true,google_subject:'fixture-bound',marketing_consent:true,external_ids_payment_customer_id:'fixture-customer'})
  assert.equal((await db.query('SELECT 1 FROM enrollments WHERE user_id=$1 AND course_id=$2 AND revoked_at IS NULL',[disabled.studentId,course.id])).rowCount,1)
  assert.equal(await retryGrowPayment(db,pending.id,{loginEmail:buyer}),'invalid')
  assert.equal(await changeLearnerEmail(db,disabled.studentId,admin.id,'different@example.invalid'),'unchanged')
  assert.equal(await changeLearnerEmail(db,first.user_id,admin.id,disabledEmail),'unchanged')
  assert.equal(await changeLearnerEmail(db,first.user_id,admin.id,' grow-updated@example.invalid '),'updated')
  assert.equal((await db.query('SELECT login_email_changed_by_id FROM users WHERE id=$1',[first.user_id])).rows[0].login_email_changed_by_id,admin.id)

  assert.equal(await send('grow-unpaid','grow-unpaid@example.invalid',{statusCode:'1'}),'ignored_not_paid')
  assert.equal((await payment('grow-unpaid')).outcome,'not_paid')
  assert.equal(await send('grow-missing',null),'needs_review')
  const missing = await payment('grow-missing')
  assert.equal(missing.review_reason,'missing_email')
  assert.equal(await retryGrowPayment(db,missing.id,{loginEmail:'grow-corrected@example.invalid'}),'processed')
  assert.equal(await send('grow-admin',admin.email),'failed')
  assert.equal((await payment('grow-admin')).review_reason,'admin_email')
  assert.equal((await db.query("SELECT 1 FROM users WHERE email='grow-unpaid@example.invalid'")).rowCount,0)
  assert.equal(await send('grow-under','grow-under@example.invalid',{sum:'1'}),'needs_review')
  assert.equal((await payment('grow-under')).review_reason,'sum_mismatch')
  assert.equal(await intakeGrow(db,token,Buffer.from('garbage'),'application/json'),'failed')

  await db.query("UPDATE domain_events SET next_attempt_at=now()+interval '1 day' WHERE type<>'grow_approve_transaction'")
  const sent: string[] = []
  const mocked: typeof fetch = async (_url,options) => {
    const id = String((options?.body as FormData).get('transactionId'))
    sent.push(id)
    if (id === 'grow-admin') return Response.json({status:0,err:{id:'71',message:'payer@example.invalid'}})
    if (id === 'grow-under') return new Response(null,{status:502})
    return Response.json({status:1})
  }
  assert.ok((await Promise.all([workOutbox(db,undefined,mocked,approval),workOutbox(db,undefined,mocked,approval)])).some(count => count > 0))
  assert.equal(sent.filter(id => id === 'grow-first').length,1)
  assert.equal((await payment('grow-first')).approve_status,'sent')
  assert.equal((await payment('grow-admin')).approve_status,'failed')
  const event = async (id: string) => (await db.query('SELECT * FROM domain_events WHERE idempotency_key=$1',['grow-approve:' + id])).rows[0]
  assert.equal((await event('grow-admin')).status,'dead')
  assert.equal((await event('grow-admin')).last_error,'grow_rejected_71')
  assert.equal(await retryOutbox(db,(await event('grow-admin')).id),true)
  assert.equal((await payment('grow-admin')).approve_status,'retrying')
  await workOutbox(db,undefined,mocked,approval)
  assert.equal((await payment('grow-admin')).approve_status,'failed')
  const transient = await event('grow-under')
  assert.equal(transient.status,'failed')
  assert.equal((await payment('grow-under')).approve_status,'retrying')
  assert.ok(transient.next_attempt_at > new Date())
  await db.query("UPDATE domain_events SET next_attempt_at=now() WHERE id=$1",[transient.id])
  await workOutbox(db,undefined,async () => {assert.fail('network must be disabled')})
  assert.equal((await event('grow-under')).status,'skipped_not_configured')
  assert.equal((await payment('grow-under')).approve_status,'not_configured')
  delete process.env.GROW_PAGE_CODE
  delete process.env.GROW_USER_ID
  assert.equal(await send('grow-no-config','grow-no-config@example.invalid'),'processed')
  assert.equal((await payment('grow-no-config')).approve_status,'not_configured')
  assert.equal((await payment('grow-no-config')).approval_data,null)
  assert.equal(await event('grow-no-config'),undefined)
  console.log('PASS Grow payment intake, replay, refunds, learner permissions, review, and outbox delivery.')
} finally {
  await payload.destroy()
}
