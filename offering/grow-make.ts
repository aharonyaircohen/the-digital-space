import {normalizeCouponCode} from '../landing/coupon-code.ts'
import {captureJourneyEmails} from '../journey/capture.ts'
import {WaitlistError} from '../waitlist/policy.ts'
import {journal} from '../conversion/store.ts'
import {masaJourneyEnabled} from '../journey/policy.ts'
import {claimCheckoutOnConnection,revalidateCheckout,settleCheckout} from '../conversion/checkout.ts'
import {inTransaction, type Connection, type Pool} from '../database/transaction.ts'
import {createEnrollStudent, StudentInputError} from '../students/enroll.ts'
import {studentRepository} from '../students/postgres.ts'
import {parseGrowMakeBody,strictGrowMakeJson} from './grow-make-body.ts'
import {readWebhookBody} from '../integrations/webhook-body.ts'
import {growMakeHash, matchesGrowMakeHash, newGrowMakeNotifySecret, newGrowMakeReference,
  growMakeCreationRequest, parseGrowMakeCreationResponse, normalizeGrowMakeCallback,
  evaluateGrowMakeDecision, toDecisionIntent, type GrowMakeDecision, type GrowMakeCallbackFields,
  type GrowMakeLinkBinding, type GrowMakeDecisionIntent, type GrowMakeDecisionBinding} from './provider.ts'
import {readGrowMakeConfig, readGrowMakeApprovalTransport, type GrowMakeConfig} from './grow-make-config.ts'
import {createCheckoutIntentOnConnection, type GrowMakeIntentInit} from './store.ts'
import type {ConsentFields} from '../landing/consent-parse.ts'

export const GROW_MAKE_HEADER = 'x-grow-make-secret'
export const MAKE_TIMEOUT_MS = 20000
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

export type MakeCallOptions = {
  config?: GrowMakeConfig
  send?: typeof fetch
  now?: string
  transport?: {aUrl:string; headerSecret:string}
}
export type GrowMakeResult = {ok:true; url:string; intentId:string; reference:string} | {ok:false; reason:string}
export type GrowMakeCallbackResult = {status:number; result:string; decision?:GrowMakeDecision; approval?:boolean}

/** Shared-secret header checked by Make before any provider action; no redirects, short timeout. */
export async function callMakeScenario(url: string, headerSecret: string, payload: Record<string, unknown>, send: typeof fetch = fetch) {
  try {
    const response = await send(url, {
      method:'POST', redirect:'error', signal:AbortSignal.timeout(MAKE_TIMEOUT_MS),
      headers:{'content-type':'application/json', accept:'application/json', [GROW_MAKE_HEADER]:headerSecret},
      body:JSON.stringify(payload),
    })
    if (!response.ok) return {ok:false as const, reason:'make_http_' + response.status}
    let body: unknown
    try {const result=await readWebhookBody(response);if(result.oversized)throw Error('oversize');body = strictGrowMakeJson(new TextDecoder('utf-8',{fatal:true}).decode(result.body))} catch {return {ok:false as const, reason:'invalid_creation_response'}}
    if (!isRecord(body)) return {ok:false as const, reason:'invalid_creation_response'}
    return {ok:true as const, body}
  } catch {
    return {ok:false as const, reason:'make_unavailable'}
  }
}

async function loadBinding(db: Pick<Connection,'query'>, intentId: string) {
  const {rows:[binding]} = await db.query<{
    intent_id:string; reference:string; environment:string; payment_url:string
    payment_link_process_id:string; payment_link_process_token_hash:string
  }>('SELECT * FROM grow_make_link_bindings WHERE intent_id=$1',[intentId])
  return binding
}

/** Authenticated session identity is rechecked against the DB; browser email is never authority. */
export async function createGrowMakeIntent(pool: Pool, input: {
  slug:string; fields:ConsentFields; revision:string; ip:string; screeningPass?:string; idempotencyKey:string; learnerId:number; conversion?:{user:unknown;requestId:string}
}, options: MakeCallOptions = {}): Promise<GrowMakeResult> {
  const config = options.config ?? readGrowMakeConfig()
  if (input.conversion && (!masaJourneyEnabled() || input.slug!=='masa-banishima'))return {ok:false,reason:'unavailable'}
  if (!config || !config.creationEnabled) return {ok:false,reason:'unavailable'}
  if(!Number.isSafeInteger(input.learnerId)||!/^[a-f0-9]{64}$/.test(input.idempotencyKey))return {ok:false,reason:'identity_required'}
  const reference=newGrowMakeReference(), notifySecret=newGrowMakeNotifySecret()
  const confirmationUrl=(id:string)=>'/courses/'+encodeURIComponent(input.slug)+'/consent?intent='+encodeURIComponent(id)
  const notifyUrl=config.notifyOrigin+'/api/webhooks/grow-make/'+notifySecret
  const prepared=await inTransaction(pool,async db=>{
    if(input.conversion)await db.query("SELECT set_config('conversion.command','authorized',true); SELECT set_config('waitlist.command','authorized',true)")
    if(input.conversion)await db.query('SAVEPOINT journey_preparation')
    const reject=async(reason:string)=>{
      if(input.conversion)await db.query('ROLLBACK TO SAVEPOINT journey_preparation')
      return {ok:false as const,reason}
    }
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['student-email:'+input.fields.email])
    const {rows:[learner]}=await db.query("SELECT id FROM users WHERE id=$1 AND role='learner' AND disabled=false AND lower(btrim(email))=$2 FOR UPDATE",[input.learnerId,input.fields.email])
    if(!learner)return reject('identity_required')
    const conversion=input.conversion ? await claimCheckoutOnConnection(db,(await db.query('SELECT id FROM courses WHERE slug=$1',[input.slug])).rows[0].id,input.conversion.user,{requestId:input.conversion.requestId,payload:{fields:input.fields,revision:input.revision}},undefined,true) : null
    if(conversion?.status==='settled')return reject('already_enrolled')
    await db.query('SELECT pg_advisory_xact_lock(734843,hashtext($1))',[input.idempotencyKey])
    const {rows:[replay]}=await db.query<{id:string;learner_id:number;login_email:string;course_id:number;coupon_code:string|null;status:string;expires_at:Date;consent_revision:string;commercial_revision:string;current_revision:string;slug:string}>(`SELECT i.*,c.slug,c.commerce_revision current_revision FROM checkout_intents i JOIN courses c ON c.id=i.course_id
      WHERE i.grow_make_idempotency_key=$1 OR (i.provider='grow_make' AND i.learner_id=$2 AND c.slug=$3 AND i.status IN ('created','review') AND (i.expires_at>now() OR NOT EXISTS(SELECT 1 FROM grow_make_link_bindings b WHERE b.intent_id=i.id)))
      ORDER BY i.created_at DESC LIMIT 1`,[input.idempotencyKey,input.learnerId,input.slug])
    if(replay){
      if(conversion && conversion.id!==replay.id)return reject('identity_required')
      if((replay.coupon_code??null)!==normalizeCouponCode(input.fields.scholarshipCode))return reject('coupon_unavailable')
      if(replay.learner_id!==input.learnerId||replay.login_email!==input.fields.email||replay.slug!==input.slug||replay.consent_revision!==input.revision||String(replay.commercial_revision)!==String(replay.current_revision))return reject('identity_required')
      const existing=await loadBinding(db,replay.id)
      return existing && replay.status==='created' && +replay.expires_at>Date.now() ? {ok:true as const,reused:true as const,url:input.fields.scholarshipCode?confirmationUrl(replay.id):existing.payment_url,intentId:replay.id,reference:existing.reference} : await reject('manual_review')
    }
    const check=growMakeCreationRequest({intentId:'00000000-0000-4000-8000-000000000000',reference,environment:config.environment,
      firstName:input.fields.firstName,lastName:input.fields.lastName,email:input.fields.email,phone:input.fields.phone,notifyUrl,requireMobile:config.requireMobile})
    if(!check.ok)return reject(check.reason)
    const init:GrowMakeIntentInit={reference,notifySecretHash:growMakeHash(notifySecret),environment:config.environment,idempotencyKey:input.idempotencyKey,learnerId:input.learnerId}
    const result=await createCheckoutIntentOnConnection(db,input,conversion?.id,undefined,init)
    if(!result.ok)return reject(result.reason)
    return {ok:true as const,reused:false as const,intentId:result.intentId,request:{...check.value,intentId:result.intentId,expectedAmountMinor:result.expectedAmountMinor}}
  })
  if(!prepared.ok)return prepared
  if(prepared.reused)return prepared
  // The committed unique intent is the creation claim. Concurrent refresh sees it and cannot call B.
  // No transaction or course lock spans this network request; uncertain outcomes are never retried.
  const response=await callMakeScenario(config.bUrl,config.headerSecret,{...prepared.request,...(masaJourneyEnabled()&&input.slug==='masa-banishima'?{successUrl:config.notifyOrigin+'/courses/masa-banishima/welcome'}:{})},options.send??fetch)
  const parsed=response.ok?parseGrowMakeCreationResponse(response.body,prepared.request,config.paymentHost):{ok:false as const,reason:response.reason}
  return inTransaction(pool,async db=>{
    const {rows:[intent]}=await db.query('SELECT status FROM checkout_intents WHERE id=$1 FOR UPDATE',[prepared.intentId])
    if(!parsed.ok || intent.status!=='created'){
      await db.query("UPDATE checkout_intents SET status='review' WHERE id=$1 AND status='created'",[prepared.intentId])
      return {ok:false,reason:'manual_review'}
    }
    const binding:GrowMakeLinkBinding=parsed.value
    await db.query(`INSERT INTO grow_make_link_bindings(intent_id,reference,environment,payment_url,payment_link_process_id,payment_link_process_token_hash)
      VALUES($1,$2,$3,$4,$5,$6)`,[prepared.intentId,reference,config.environment,binding.paymentUrl,binding.paymentLinkProcessId,binding.paymentLinkProcessTokenHash])
    return {ok:true,url:input.fields.scholarshipCode?confirmationUrl(prepared.intentId):binding.paymentUrl,intentId:prepared.intentId,reference}
  })
}

const reviewEnum = (reason: string | null) => reason === 'amount_mismatch' ? 'sum_mismatch' :
  reason === 'intent_expired' ? 'intent_expired' : reason === 'intent_already_used' ? 'intent_already_used' :
  reason === 'evidence_missing' ? 'evidence_missing' : null

type PriorPayment = {id:number; checkout_intent_id:string; decision_digest:string | null; approval_outcome:string | null; approval_attempts:number;approval_eligible:boolean}
type DecisionDb = {
  intent: GrowMakeDecisionIntent & {login_email:string; course_id:number;learner_id:number}
  binding: GrowMakeDecisionBinding | null
  decision: GrowMakeDecision
  callback: GrowMakeCallbackFields
  previous: PriorPayment | null
  receivedAt: string
}

/** One DB transaction owns validation, enrollment, payment and intent consumption. */
async function commitDecision(db: Connection, input: DecisionDb & {courseId:number; pageId:string | null}) {
  const {intent,binding,decision,callback,previous,receivedAt,courseId,pageId} = input
  if (decision.kind === 'duplicate' && previous) {
    return {outcome:'duplicate', paymentId:previous.id, approvalOutcome:previous.approval_outcome}
  }
  if (decision.kind === 'conflict' && previous) {
    await db.query("UPDATE payments SET grow_make_review_reason='decision_conflict' WHERE id=$1 AND grow_make_review_reason IS NULL",[previous.id])
    return {outcome:'review', paymentId:previous.id, approvalOutcome:previous.approval_outcome}
  }
  const {rows:[inbox]} = await db.query<{id:number}>(`INSERT INTO webhook_inbox(provider,external_event_id,payload,status,processed_at)
   VALUES('grow_make',$1,$2,'processed',now()) ON CONFLICT (provider,external_event_id) DO NOTHING RETURNING id`,
  ['grow-make:' + intent.environment + ':' + callback.transactionId,JSON.stringify({courseId,receivedAt,decisionDigest:decision.digest,
    reference:intent.reference,environment:intent.environment,decision:decision.kind,
    reason:'reason' in decision ? decision.reason : null})])
  if (!inbox) {
    const {rows:[prior]} = await db.query<PriorPayment>(
      "SELECT id,checkout_intent_id,decision_digest,approval_outcome,approval_attempts,approval_eligible FROM payments WHERE provider='grow_make' AND environment=$1 AND transaction_id=$2 FOR UPDATE",
      [intent.environment,callback.transactionId])
    return {outcome:'duplicate', paymentId:prior?.id ?? null, approvalOutcome:prior?.approval_outcome ?? null}
  }
  let userId: number | null = null, outcome = 'needs_review', reason = decision.kind === 'review' ? decision.reason : null
  if (decision.kind === 'accept' && binding) {
    const {rows:[course]} = await db.query<{id:number;archived_at:unknown;registration_paused:boolean}>('SELECT id,archived_at,registration_paused FROM courses WHERE id=$1 FOR SHARE',[courseId])
    if (!course) return {outcome:'failed', paymentId:null, approvalOutcome:null}
    await db.query('SAVEPOINT grow_make_enrollment')
    try {
      const repository = studentRepository(db, true)
      const existing = await repository.findByEmail(intent.login_email)
      if (!existing || existing.id!==intent.learner_id || existing.role !== 'learner' || existing.disabled || course.archived_at || course.registration_paused) {
        outcome = 'failed'; reason = 'admin_email'
      } else {
        const name = existing.name
        if (!name) throw new StudentInputError('invalid name')
        // Identity is taken from the authenticated intent, never from callback payer email.
        const result = await createEnrollStudent(repository)({
          email:intent.login_email, name,
          source:'payment_webhook', courseIds:[course.id],
        }, {coursesVerified:true})
        userId = result.studentId
        outcome = existing?.disabled ? 'needs_review' : result.addedCourseIds.length ? 'enrolled' : 'already_enrolled'
        reason = existing?.disabled ? 'learner_disabled' : null
      }
      await db.query('RELEASE SAVEPOINT grow_make_enrollment')
    } catch (error) {
      if (!(error instanceof StudentInputError)) throw error
      await db.query('ROLLBACK TO SAVEPOINT grow_make_enrollment')
      outcome = 'failed'; reason = 'invalid_learner'
    }
  }
  const {rows:[payment]} = await db.query<{id:number}>(`INSERT INTO payments(provider,environment,inbox_id,transaction_id,asmachta,status_code,
   payments_num,all_payments_num,payment_type,transaction_type_id,sum,login_email,course_id,user_id,page_id,outcome,review_reason,
   grow_make_review_reason,approve_status,approval_outcome,approval_attempts,decision_digest,grow_make_reference,paid_at,checkout_intent_id,approval_eligible,evaluated_price_minor)
   VALUES('grow_make',$2,$1,$3,$4,$5,$19,$20,$21,$22,$6,$7,$8,$9,$10,$11,$12,$13,'not_configured','pending',0,$14,$15,$16,$17,$18,$23)
   ON CONFLICT (provider,environment,transaction_id) DO NOTHING RETURNING id`,
  [inbox.id,intent.environment,callback.transactionId,callback.asmachta,callback.statusCode,
   callback.amountMinor === null ? null : (callback.amountMinor / 100).toFixed(2),
   decision.kind === 'accept' ? intent.login_email : null, courseId, userId, pageId, outcome, reviewEnum(reason), reason,
   decision.digest,intent.reference,decision.kind === 'accept' && outcome !== 'failed' ? receivedAt : null,intent.id,decision.approvalEligible && reason!=='admin_email' && reason!=='invalid_learner',/^\d{1,6}$/.test(callback.paymentsNum)?Number(callback.paymentsNum):null,/^\d{1,6}$/.test(callback.allPaymentsNum)?Number(callback.allPaymentsNum):null,callback.paymentType,callback.transactionTypeId,intent.price_minor])
  if (!payment) return {outcome:'duplicate', paymentId:null, approvalOutcome:null}
  await db.query('UPDATE payments SET coupon_code=$2,discounted_payment=$3 WHERE id=$1',[payment.id,intent.coupon_code??null,callback.amountMinor!==null && callback.amountMinor!==Number(intent.price_minor)])
  if(decision.kind==='accept' && ['enrolled','already_enrolled'].includes(outcome)){
    if(intent.coupon_id){
      const {rows:[coupon]}=await db.query('UPDATE coupons SET uses=uses+1,updated_at=now() WHERE id=$1 AND uses<max_uses RETURNING id',[intent.coupon_id])
      if(!coupon)throw Error('Reserved coupon capacity unavailable')
      await db.query('INSERT INTO coupon_redemptions(coupon_id,course_id,email,payment_id,user_id) VALUES($1,$2,$3,$4,$5)',[intent.coupon_id,courseId,intent.login_email,payment.id,userId])
    }
  }
  await db.query("UPDATE checkout_intents SET status=$2,payment_id=$3 WHERE id=$1 AND status='created' AND payment_id IS NULL",
    [intent.id,outcome === 'enrolled' || outcome === 'already_enrolled' ? 'paid' : 'review',payment.id])
  return {outcome,paymentId:payment.id,approvalOutcome:'pending',canApprove:decision.approvalEligible && reason!=='admin_email' && reason!=='invalid_learner'}
}

export async function processGrowMakeCallback(pool: Pool, input: {
  secret:string; body:Uint8Array; contentType:string; oversized:boolean
}, options: MakeCallOptions = {}): Promise<GrowMakeCallbackResult> {
  if (typeof input.secret !== 'string' || !/^[a-f0-9]{64}$/.test(input.secret)) return {status:404, result:'not_found'}
  const secretHash = growMakeHash(input.secret)
  const {rows:[candidate]} = await pool.query<{id:string}>(
    "SELECT id FROM checkout_intents WHERE notify_secret_hash=$1 AND provider='grow_make'",[secretHash])
  if (!candidate) return {status:404, result:'not_found'}
  if (input.oversized) return {status:413, result:'invalid_body'}
  const parsed = await parseGrowMakeBody(input.body, input.contentType)
  const normalized = normalizeGrowMakeCallback(parsed)
  if (!normalized.ok) return {status:400, result:'invalid_body'}
  const callback = normalized.value

  const committed = await inTransaction(pool, async db => {
    const {rows:[identity]}=await db.query('SELECT login_email FROM checkout_intents WHERE id=$1',[candidate.id])
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['student-email:'+identity.login_email])
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['grow-make-transaction:'+callback.transactionId])
    const {rows:[intent]} = await db.query<GrowMakeDecisionIntent & {login_email:string; course_id:number;learner_id:number}>(
      'SELECT * FROM checkout_intents WHERE id=$1 FOR UPDATE',[candidate.id])
    if (!intent || !matchesGrowMakeHash(input.secret, intent.notify_secret_hash) || intent.provider !== 'grow_make') return null
    const {rows:[binding]} = await db.query<GrowMakeDecisionBinding & {payment_url:string}>(
      'SELECT * FROM grow_make_link_bindings WHERE intent_id=$1',[intent.id])
    const {rows:[previous]} = await db.query<PriorPayment>(
      "SELECT id,checkout_intent_id,decision_digest,approval_outcome,approval_attempts,approval_eligible FROM payments WHERE provider='grow_make' AND environment=$1 AND transaction_id=$2 FOR UPDATE",
      [intent.environment,callback.transactionId])
    const decisionIntent = {...toDecisionIntent(intent), login_email:intent.login_email, course_id:intent.course_id}
    const {rows:[conversion]}=await db.query('SELECT id,offering_id FROM conversion_checkouts WHERE id=$1',[intent.id])
    let conversionUnavailable=false
    if(conversion){
      await db.query("SELECT set_config('conversion.command','authorized',true); SELECT set_config('waitlist.command','authorized',true)")
      if(!previous){
        try{await revalidateCheckout(db,conversion.id,intent.learner_id,undefined,true)}
        catch(error){if(!(error instanceof WaitlistError))throw error;conversionUnavailable=true}
      }
    }
    let decision:GrowMakeDecision = previous && previous.checkout_intent_id!==intent.id ? {kind:'conflict' as const,digest:'',reason:'decision_conflict' as const,approvalEligible:false as const} : evaluateGrowMakeDecision({intent:decisionIntent,binding:binding ?? null,callback,previous:previous ?? null,now:options.now})
    if(conversionUnavailable)decision=decision.kind==='accept'
      ? {kind:'review',digest:decision.digest,reason:'conversion_unavailable',approvalEligible:false}
      : {...decision,approvalEligible:false}
    if(decision.kind==='accept'){
      const {rows:[eligible]}=await db.query("SELECT id FROM users WHERE id=$1 AND role='learner' AND disabled=false AND lower(btrim(email))=$2 FOR SHARE",[intent.learner_id,intent.login_email])
      const {rows:[course]}=await db.query('SELECT id FROM courses WHERE id=$1 AND archived_at IS NULL AND registration_paused=false FOR SHARE',[intent.course_id])
      if(!eligible||!course)decision={kind:'review',digest:decision.digest,reason:'invalid_learner',approvalEligible:false}
    }
    // Keep approval and settlement serialized by the intent/transaction locks. No access or
    // coupon use is committed until A confirms Grow approval over the authenticated transport.
    let approved=previous?.approval_outcome==='approved'
    if(decision.kind==='accept' && !approved){
      const transport=options.transport??readGrowMakeApprovalTransport(process.env,intent.environment)
      if(!transport || !callback.approval)return {approvalUnfinished:true as const,decision}
      const response=await callMakeScenario(transport.aUrl,transport.headerSecret,{...callback.approval},options.send??fetch)
      if(!response.ok || String(response.body.status)!=='1' || response.body.err!=='')return {approvalUnfinished:true as const,decision}
      approved=true
    }
    const record = await commitDecision(db,{intent:decisionIntent,binding:binding ?? null,decision,callback,previous:previous ?? null,
      receivedAt:options.now ?? new Date().toISOString(),courseId:intent.course_id,pageId:binding?.payment_link_process_id ?? null})
    if(approved && record.paymentId)await db.query("UPDATE payments SET approval_outcome='approved',approval_attempts=approval_attempts+1 WHERE id=$1 AND approval_outcome IS DISTINCT FROM 'approved'",[record.paymentId])
    if(conversion && conversionUnavailable && !previous && record.paymentId){
      await db.query("UPDATE conversion_checkouts SET status='exception',updated_at=now() WHERE id=$1 AND status='pending'",[conversion.id])
      await journal(db,conversion.offering_id,'checkout_receipt_review','verified_provider',{checkoutId:conversion.id,paymentId:record.paymentId,reason:'conversion_unavailable'})
    }
    if(conversion && decision.kind==='accept' && record.paymentId && ['enrolled','already_enrolled'].includes(record.outcome)){
      const {rows:[enrollment]}=await db.query('UPDATE enrollments SET conversion_offering_id=c.offering_id,conversion_checkout_id=c.id FROM conversion_checkouts c WHERE c.id=$1 AND enrollments.user_id=c.learner_id AND enrollments.course_id=$2 AND enrollments.revoked_at IS NULL RETURNING enrollments.id',[conversion.id,intent.course_id])
      if(!enrollment)throw Error('conversion_enrollment_required')
      await db.query("UPDATE payments SET conversion_checkout_id=$2,verification_version='intent-v1' WHERE id=$1",[record.paymentId,conversion.id])
      await settleCheckout(db,conversion.id,{paymentId:record.paymentId,enrollmentId:enrollment.id,providerReference:'grow_make:'+intent.environment+':'+callback.transactionId},undefined,true)
    }
    return {approvalUnfinished:false as const,decision,record,environment:intent.environment}
  })
  if (!committed) return {status:404, result:'not_found'}
  if(committed.approvalUnfinished)return {status:503,result:'approval_unfinished',decision:committed.decision,approval:false}
  const {decision,record}=committed
  if(record.paymentId && decision.kind==='accept' && ['enrolled','already_enrolled'].includes(record.outcome)){
    const {rows:[payment]}=await pool.query('SELECT course_id FROM payments WHERE id=$1',[record.paymentId])
    if(payment)await captureJourneyEmails(pool,payment.course_id,'confirmation',record.paymentId).catch(()=>{})
  }
  return {status:200,result:decision.kind==='accept'&&['enrolled','already_enrolled'].includes(record.outcome)?'processed':decision.kind==='duplicate'?'duplicate':'review',decision,approval:decision.kind==='accept'}
}

/** Reads a bounded request and delegates to the shared callback decision engine. */
export async function handleGrowMakeCallback(request: Request, secret: string, pool: Pool, options: MakeCallOptions = {}): Promise<GrowMakeCallbackResult> {
  const {body,oversized} = await readWebhookBody(request)
  return processGrowMakeCallback(pool,{secret, body, contentType:request.headers.get('content-type') ?? '', oversized},options)
}
