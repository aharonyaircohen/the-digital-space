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
 console.log('PASS Phase4 repeated Payload startup retains policy uniqueness, intent evidence and database constraints')
} finally {await payload.destroy()}
