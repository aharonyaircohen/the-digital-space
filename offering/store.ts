import {reservePaidCoupon} from '../landing/paid-coupon.ts'
import {fullConsentWording} from '../landing/consent-label.ts'
import {preparedSimulationOffering} from '../simulation/prerequisites.ts'
import {simulationOffering,type SimulationContext} from '../simulation/policy.ts'
import {approvedManifest} from './approved-manifests.ts'
import {reconciliationEvidence} from './reconciliation-evidence.ts'
import {freshScreeningPass} from './screening.ts'
import type {Connection, Pool} from '../database/transaction.ts'
import {inTransaction} from '../database/transaction.ts'
import {decimalToMinor, resolveCourseOffering, type OfferingCourse} from './domain.ts'
import {growMakeFeatureEnabled} from './grow-make-config.ts'
import {correlationReady, checkoutProviderUrl} from './provider.ts'
import {createHash, randomUUID} from 'node:crypto'
import type {ConsentFields} from '../landing/consent-parse.ts'

export type OfferingRow = OfferingCourse & {title: string; landing: NonNullable<OfferingCourse['landing']> & {
 heroTitle?: string; lead?: string; sections?: unknown; faqs?: unknown; seoTitle?: string; seoDescription?: string; heroId?:number; shareImageId?:number; whatsAppUrl?:string
}}
export function offeringFromRow(row: Record<string, unknown>): OfferingRow {
 const group = (prefix: string) => Object.fromEntries(Object.entries(row).filter(([k])=>k.startsWith(prefix+'_')).map(([k,v])=>[
  k.slice(prefix.length+1).replace(/_([a-z])/g,(_,s:string)=>s.toUpperCase()), v instanceof Date ? v.toISOString() : v]))
 const course = {conversion:row.conversion_state?{state:String(row.conversion_state),startsAt:row.conversion_starts_at?new Date(String(row.conversion_starts_at)).toISOString():null,expiresAt:row.conversion_expires_at?new Date(String(row.conversion_expires_at)).toISOString():null,capacity:row.conversion_capacity==null?null:Number(row.conversion_capacity)}:null,waitlistPolicy: row.waitlist_policy_mode ? {mode:row.waitlist_policy_mode} : null,id:Number(row.id),title:String(row.title),slug:row.slug,archivedAt:row.archived_at,registrationPaused:row.registration_paused,
  interestFormOpen:row.interest_form_open,commerce:group('commerce'),schedule:group('schedule'),landing:group('landing')} as OfferingRow
 if (course.commerce?.priceMinor != null) course.commerce.priceMinor=Number(course.commerce.priceMinor)
 if (course.commerce?.revision != null) course.commerce.revision=Number(course.commerce.revision)
 return course
}
export async function readOffering(db: Pick<Pool,'query'>, slug: string, lock = false) {
 if (!/^(?=.*[a-z])[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length>100) return null
 const {rows:[row]} = await db.query('SELECT * FROM courses WHERE slug=$1'+(lock?' FOR SHARE':''), [slug])
 if (!row) return null
 const {rows:[policy]} = await db.query('SELECT mode FROM course_registration_policies WHERE course_id=$1',[row.id])
 const {rows:[conversion]}=process.env.WAITLIST_CONVERSION_ENABLED==='true'?await db.query("SELECT state,starts_at,expires_at,capacity FROM registration_offerings WHERE course_id=$1 AND state<>'archived'",[row.id]):{rows:[]}
 return offeringFromRow({...row,waitlist_policy_mode:policy?.mode,conversion_state:conversion?.state,conversion_starts_at:conversion?.starts_at,conversion_expires_at:conversion?.expires_at,conversion_capacity:conversion?.capacity})
}
export const offeringOptions = () => ({forceClosed:process.env.OFFERING_CHECKOUT_CLOSED === 'true',correlationReady:correlationReady||growMakeFeatureEnabled(),personalLinks:growMakeFeatureEnabled()})
export type ConsentSnapshot = {checkboxLabel?: string; wording: string; wordingVersion: string; marketingWording: string; marketingWordingVersion: string}
export async function approvedPolicy(db: Pick<Pool,'query'>, key: string, kind:'consent'|'screening') {
 const {rows:[row]}=await db.query<{snapshot:Record<string,unknown>}>('SELECT snapshot FROM offering_policies WHERE key=$1 AND kind=$2 AND published_at<=now()', [key,kind])
 return row?.snapshot ?? null
}
export const digest = (s:string) => createHash('sha256').update(s).digest('hex')
/** Authoritative checks and both evidence rows share the course lock and commit. */
export async function createCheckoutIntent(pool: Pool, input: {slug:string; fields:ConsentFields; revision:string; ip:string; screeningPass?:string}) {
 return inTransaction(pool,db=>createCheckoutIntentOnConnection(db,input))
}
export type GrowMakeIntentInit = Readonly<{reference:string; notifySecretHash:string; environment:string; idempotencyKey:string;learnerId?:number}>
export async function createCheckoutIntentOnConnection(db:Connection,input:{slug:string;fields:ConsentFields;revision:string;ip:string;screeningPass?:string},conversionCheckoutId?:string, simulation?:SimulationContext, growMake?:GrowMakeIntentInit) {
  const emailHash=digest(input.fields.email), ipHash=digest(input.ip)
  // Deterministic order serializes the whole count+attempt+intent operation.
  await db.query('SELECT pg_advisory_xact_lock(734841,hashtext($1))',[ipHash])
  await db.query('SELECT pg_advisory_xact_lock(734842,hashtext($1))',[emailHash])
  const {rows:[count]}=await db.query<{n:string}>(`SELECT count(*)::text n FROM offering_attempts
   WHERE created_at>now()-interval '15 minutes' AND (ip_hash=$1 OR email_hash=$2)`,[ipHash,emailHash])
  if (Number(count.n)>=5) return {ok:false as const,reason:'rate_limited'}
  await db.query('INSERT INTO offering_attempts(ip_hash,email_hash) VALUES($1,$2)',[ipHash,emailHash])
  const course=await readOffering(db,input.slug,true)
  if (!course) return {ok:false as const,reason:'unavailable'}
  const effective = simulation ? preparedSimulationOffering(course) : simulationOffering(course)
  const resolved=resolveCourseOffering(effective,new Date(),{...offeringOptions(),correlationReady:!!simulation || !!growMake || correlationReady,personalLinks:!!growMake&&!simulation})
  if (!simulation && course.conversion&&!conversionCheckoutId) return {ok:false as const,reason:'conversion_reference_required'}
  if (growMake && !simulation && (effective.commerce?.priceMinor!==36000 || effective.commerce?.currency!=='ILS'))return {ok:false as const,reason:'unavailable'}
  if (!resolved.checkoutReady || input.revision!==effective.landing.consentRevision || (input.fields.scholarshipCode && !growMake)) return {ok:false as const,reason:'unavailable'}
  const reserved=input.fields.scholarshipCode && growMake ? await reservePaidCoupon(db,course.id,input.fields.scholarshipCode,input.fields.email,Number(effective.commerce!.priceMinor)) : null
  if(input.fields.scholarshipCode && !reserved)return {ok:false as const,reason:'coupon_unavailable'}
  const expectedAmountMinor=reserved?.amount??Number(effective.commerce!.priceMinor)
  const policy=await approvedPolicy(db,input.revision,'consent')
  if (!policy || ['wording','wordingVersion','marketingWording','marketingWordingVersion'].some(k=>typeof policy[k]!=='string'|| !policy[k])) return {ok:false as const,reason:'unavailable'}
  const snapshot=policy as ConsentSnapshot
  const screeningId=resolved.screeningRequired?await freshScreeningPass(db,input.screeningPass,input.slug,course.id,course.landing.screeningPolicy!,process.env.PAYLOAD_SECRET||''):null
  if (resolved.screeningRequired) {
   if (!screeningId || !await approvedPolicy(db,course.landing.screeningPolicy!,'screening')) return {ok:false as const,reason:'screening_required'}
  }
  const id=conversionCheckoutId??randomUUID(),url=growMake && !simulation ? '' : checkoutProviderUrl(effective.commerce!.growPageUrl!,id,!!simulation)
  if (!growMake && !url) return {ok:false as const,reason:'unavailable'}
  const f=input.fields
  const {rows:[consent]}=await db.query<{id:number}>(`INSERT INTO course_consents(first_name,last_name,email,phone,course_id,slug,wording_version,wording,
   marketing_opt_in,marketing_wording_version,marketing_wording,screening_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
  [f.firstName,f.lastName,f.email,f.phone,course.id,course.slug,snapshot.wordingVersion,fullConsentWording(snapshot),f.marketingOptIn,snapshot.marketingWordingVersion,snapshot.marketingWording,screeningId])
  await db.query(`INSERT INTO checkout_intents(id,course_id,commercial_revision,price_minor,currency,expected_page_id,consent_id,consent_revision,consent_snapshot,screening_id,screening_policy,login_email,expires_at${growMake ? ',provider,environment,grow_make_reference,notify_secret_hash,grow_make_idempotency_key,learner_id,expected_amount_minor,coupon_id,coupon_code' : ''})
   VALUES($1,$2,$3,$4,'ILS',$5,$6,$7,$8,$9,$10,$11,now()+interval '30 minutes'${growMake ? ',$12,$13,$14,$15,$16,$17,$18,$19,$20' : ''})`,
  [id,course.id,effective.commerce!.revision,effective.commerce!.priceMinor,growMake&&!simulation?null:effective.commerce!.growPageId,consent.id,input.revision,JSON.stringify({...snapshot,marketingOptIn:f.marketingOptIn}),screeningId,effective.landing.screeningPolicy??null,f.email,
   ...(growMake ? [simulation?null:'grow_make',growMake.environment,growMake.reference,growMake.notifySecretHash,growMake.idempotencyKey,growMake.learnerId??simulation?.learnerId??null,expectedAmountMinor,reserved?.coupon.id??null,reserved?.coupon.code??null] : [])])
  return {ok:true as const,url:url??'',intentId:id,expectedAmountMinor}
}
export type Reconciliation = {courseId:number; actor:string; approvalReference:string; hashes:Record<string,string>;
 priceMinor:number; growPageId:string|null; growPageUrl:string; effectiveConfig:Record<string,unknown>|null; policy:'intentRequired'|'legacyGrandfathered'}
/** Explicit reviewed manifest, never environment-default inference or automatic price publication. */
export async function reconcileOffering(pool: Pool, manifest: Reconciliation) {
 return inTransaction(pool, db => reconcileOfferingOnConnection(db, manifest))
}
/** Caller owns the transaction; standalone callers retain repeat rejection. */
export async function reconcileOfferingOnConnection(db: Connection, manifest: Reconciliation) {
 if (!manifest.actor.trim() || !manifest.approvalReference.trim()) throw new Error('Review required')
 if ((manifest.policy!=='legacyGrandfathered'&&manifest.effectiveConfig===null)||(manifest.effectiveConfig!==null&&!Object.keys(manifest.effectiveConfig).length)) throw new Error('Captured effective config required')
 const {rows:[course]}=await db.query('SELECT id,commerce_reconciled FROM courses WHERE id=$1 FOR UPDATE',[manifest.courseId])
 const {rows:[journal]}=await db.query('SELECT * FROM offering_migration_journal WHERE course_id=$1 FOR UPDATE',[manifest.courseId])
 const reviewed=await approvedManifest(db,manifest.courseId,true)
 const evidence=reconciliationEvidence(manifest.courseId,course?.commerce_reconciled,journal??null,manifest,reviewed)
 if (!evidence.ok) throw new Error(evidence.reason==='price'?'Invalid original verification price; manual evidence required':'Unreviewed or stale manifest')
 manifest=evidence.manifest
 await db.query("SELECT set_config('offering.reconcile','reviewed',true)")
 await db.query('UPDATE offering_migration_journal SET original_effective_config=$2,reconciliation=$3 WHERE course_id=$1',[manifest.courseId,manifest.effectiveConfig===null?null:JSON.stringify(manifest.effectiveConfig),JSON.stringify(manifest)])
 // Stay closed: opening is a separate, explicit Admin operation after parity review.
 await db.query(`UPDATE courses SET commerce_price_minor=$2,commerce_currency='ILS',commerce_grow_page_id=$3,commerce_grow_page_url=$4,
  commerce_verification_policy=$5,commerce_reconciled=true,commerce_registration_mode='closed' WHERE id=$1`,
 [manifest.courseId,manifest.priceMinor,manifest.growPageId,manifest.growPageUrl,manifest.policy])
}
export type CheckoutIntent = {grow_make_reference?:string|null;id:string;course_id:number;expected_page_id:string;price_minor:string|number;expires_at:string|Date;login_email:string;status:string;payment_id:number|null;consent_snapshot:unknown;screening_policy?:string|null;screening_id?:number|null}
export function intentReceiptReason(intent:CheckoutIntent, receipt:{pageId:string|null;sum:string|null;loginEmail:string|null}, courseId:number, receivedAt:string) {
 if(intent.payment_id!==null||intent.status==='paid')return 'intent_already_used'
 if(!Number.isFinite(+new Date(intent.expires_at))||!Number.isFinite(+new Date(receivedAt)))return 'intent_expired'
 if (intent.course_id!==courseId) return 'course_mismatch'
 if (intent.expected_page_id!==receipt.pageId) return 'page_mismatch'
 const sum=decimalToMinor(receipt.sum)
 if (sum===null || sum<Number(intent.price_minor)) return 'sum_mismatch'
 if (+new Date(receivedAt)>=+new Date(intent.expires_at)) return 'intent_expired'
 if (!intent.consent_snapshot || intent.screening_policy && !intent.screening_id) return 'evidence_missing'
 return null
}
export async function loadIntent(db:Connection,id:string) {
 const {rows:[intent]}=await db.query<CheckoutIntent>('SELECT * FROM checkout_intents WHERE id=$1 FOR UPDATE',[id]); return intent
}
