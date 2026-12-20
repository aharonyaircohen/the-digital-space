import {randomBytes,randomUUID} from 'node:crypto'
import {growHash} from '../grow/token.ts'
import {intakeGrow} from '../grow/intake.ts'
import assert from 'node:assert/strict'
import {getPayload} from 'payload'
import config from '../payload.config.ts'
const u=new URL(process.env.DATABASE_URL||'')
if(u.hostname!=='127.0.0.1'||!/^\/cms_phase4(?:_[a-z0-9_]+)?$/.test(u.pathname)||process.env.EMAIL_SENDING_ENABLED!=='false')throw Error('Owned disposable Phase4 database only')
const payload=await getPayload({config})
try {
 const db=payload.db.pool
 const {rows:[evidence]}=await db.query('SELECT (SELECT count(*)::int FROM checkout_intents) intents,(SELECT count(*)::int FROM offering_policies) policies')
 assert.equal(evidence.intents,1,'restart retains immutable accepted intent')
 assert(evidence.policies>=1,'restart retains approved policies')
 const {rows}=await db.query("SELECT conname FROM pg_constraint WHERE conrelid='checkout_intents'::regclass")
 for(const name of ['checkout_intents_course_id_fkey','checkout_intents_consent_id_fkey','checkout_intents_consent_revision_fkey','checkout_intents_screening_policy_fkey','checkout_intents_payment_id_fkey','checkout_intents_price_minor_check','checkout_intents_currency_check','checkout_intents_status_check']) assert(rows.some(row=>row.conname===name),name+' survives schema-push restart')
 const {rows:columns}=await db.query("SELECT column_name FROM information_schema.columns WHERE table_name='payments' AND column_name IN ('policy_history_id','checkout_intent_id')")
 assert.equal(columns.length,2,'schema push retains both server-only payment evidence columns')
 const course=await payload.create({collection:'courses',data:{title:'Synthetic restart fixture',slug:'synthetic-restart-'+randomUUID(),format:'document',state:'draft'}})
 const callbackToken=randomBytes(32).toString('hex')
 await db.query('UPDATE courses SET grow_webhook_token_hash=$2 WHERE id=$1',[course.id,growHash(callbackToken)])
 const transactionId='restart-'+randomUUID()
 const body=Buffer.from(JSON.stringify({data:{transactionId,statusCode:'2',sum:'1',payerEmail:'restart@proof.invalid',fullName:'Synthetic restart fixture'}}))
 assert.equal(await intakeGrow(db,callbackToken,body,'application/json'),'needs_review','authenticated required-intent receipt remains review after restart')
 assert.equal(await intakeGrow(db,callbackToken,body,'application/json'),'duplicate')
 const {rows:[payment]}=await db.query('SELECT verification_version,policy_history_id,checkout_intent_id FROM payments WHERE transaction_id=$1',[transactionId])
 assert.equal(payment.verification_version,'policy-v1')
 assert(payment.policy_history_id!==null)
 assert.equal(payment.checkout_intent_id,null)
 console.log('PASS Phase4 repeated Payload startup retains policy uniqueness, intent evidence and database constraints')
} finally {await payload.destroy()}
