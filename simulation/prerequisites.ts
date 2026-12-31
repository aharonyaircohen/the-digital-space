import type {Connection,Pool} from '../database/transaction.ts'
import type {OfferingCourse} from '../offering/domain.ts'
import {safetyWording,safetyWordingVersion} from '../landing/site.ts'
import {marketingOptInWording,marketingOptInVersion} from '../landing/marketing-opt-in.ts'
import {requirePaymentSimulation} from './config.ts'
import {simulationLearner} from './policy.ts'
export const simulationConsentRevision='payment-simulation-masa-v1'
export const simulationConsent={wording:safetyWording,wordingVersion:safetyWordingVersion,marketingWording:marketingOptInWording,marketingWordingVersion:marketingOptInVersion}
export type SimulationJourney='normal'|'conversion'
export function simulationJourney(value:unknown):SimulationJourney {
 if(value!=='normal'&&value!=='conversion')throw new Error('invalid_journey')
 return value
}
/** An explicitly test-only commercial snapshot. Public CMS records stay untouched. */
export function preparedSimulationOffering<T extends OfferingCourse>(course:T):T {
 requirePaymentSimulation()
 if(course.slug!=='masa-banishima'||course.archivedAt||course.registrationPaused)throw new Error('simulation_course_unavailable')
 return {...course,conversion:null,waitlistPolicy:null,
  schedule:{paymentRequiresDates:false,datesAnnounced:false},
  commerce:{priceMinor:36000,currency:'ILS',growPageId:'simulation:masa-stage-a',growPageUrl:'https://pay.grow.link/payment-simulation',revision:1,registrationMode:'open',verificationPolicy:'intentRequired',reconciled:true},
  landing:{...course.landing,enabled:true,published:true,consentRevision:simulationConsentRevision,screeningPolicy:null}}
}
/** Immutable, namespaced policy only; never bind it to a public course. Replays verify parity. */
export async function ensureSimulationConsent(db:Connection){
 await db.query(`INSERT INTO offering_policies(key,kind,snapshot,approved_by,approval_reference,published_at)
 VALUES($1,'consent',$2,'tasks#119 simulator','tasks#119 simulator-only reuse of existing source consent',date_trunc('second',now())) ON CONFLICT(key) DO NOTHING`,[simulationConsentRevision,JSON.stringify(simulationConsent)])
 const {rows:[row]}=await db.query('SELECT kind,snapshot FROM offering_policies WHERE key=$1',[simulationConsentRevision])
 if(row?.kind!=='consent'||Object.entries(simulationConsent).some(([k,v])=>row.snapshot[k]!==v))throw new Error('simulation_policy_conflict')
}
/** Only synthetic entries owned by this adapter are eligible. No real entry is altered. */
export async function simulationEntry(db:Connection,courseId:number,learner:{id:number;email:string}) {
 const {rows:[prior]}=await db.query('SELECT * FROM course_waitlist_entries WHERE course_id=$1 AND email_normalized=$2 FOR UPDATE',[courseId,learner.email])
 if(prior){
  if(prior.request_wording_version!==simulationConsentRevision||!['waiting','notified'].includes(prior.status)||prior.converted_at||prior.unsubscribed_at)throw new Error('simulation_entry_unavailable')
  return prior.id as number
 }
 const {rows:[entry]}=await db.query(`INSERT INTO course_waitlist_entries(course_id,full_name,email_normalized,status,first_source,requested_at,status_changed_at,request_wording_version)
 VALUES($1,'Synthetic payment learner',$2,'waiting','direct',now(),now(),$3) RETURNING id`,[courseId,learner.email,simulationConsentRevision])
 await db.query("INSERT INTO course_waitlist_status_events(entry_id,to_status,reason,service_actor,occurred_at) VALUES($1,'waiting','course_request','payment_simulation',now())",[entry.id])
 return entry.id as number
}
export async function requireSimulationCheckout(db:Pick<Pool,'query'>,id:string,user:unknown,lock=false){
 const learner=await simulationLearner(db,user)
 const {rows:[run]}=await db.query(`SELECT s.*,i.course_id,i.login_email FROM payment_simulation_checkouts s JOIN checkout_intents i ON i.id=s.id
 WHERE s.id=$1 AND s.learner_id=$2 AND i.login_email=$3`+(lock?' FOR UPDATE OF s':''),[id,learner.id,learner.email])
 if(!run)throw new Error('simulation_provenance_required')
 return run
}
