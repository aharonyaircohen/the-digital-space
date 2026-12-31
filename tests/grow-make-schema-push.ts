/** Regress populated local restart: server-only SQL evidence must survive Payload schema push. */
import assert from 'node:assert/strict'
import pg from 'pg'
import {getPayload} from 'payload'
import config from '../payload.config'
const url=new URL(process.env.DATABASE_URL??'')
assert.equal(url.hostname,'127.0.0.1');assert.equal(url.port,'55519');assert.equal(url.pathname,'/task119_t130_schema')
assert.equal(process.env.NODE_ENV,'development');assert.equal(process.env.APP_ENV,'local');assert.equal(process.env.EMAIL_SENDING_ENABLED,'false')
const db=new pg.Pool({connectionString:url.href})
let payload:Awaited<ReturnType<typeof getPayload>>|undefined
const snapshot=async()=> (await db.query(`SELECT count(*)::int count,
 count(*) FILTER(WHERE grow_make_reference IS NOT NULL)::int references,
 md5(coalesce(jsonb_agg(jsonb_build_array(id,grow_make_reference,approval_eligible) ORDER BY id)::text,'[]')) hash FROM payments`)).rows[0]
try{
 if(process.env.T130_SCHEMA_SEED==='true'){
  payload=await getPayload({config})
  await db.query(`INSERT INTO payments(provider,environment,transaction_id,outcome,approve_status,grow_make_reference,approval_eligible)
   VALUES('grow_make','sandbox','schema-proof-eligible','needs_review','not_configured',repeat('a',32),true),
   ('grow_make','sandbox','schema-proof-ineligible','needs_review','not_configured',repeat('b',32),false),
   ('grow',NULL, 'schema-proof-legacy','needs_review','not_configured',NULL,false)`)
  console.log('PASS seeded three local payments with distinct server-only evidence; restart separately')
 }else{
 const before=await snapshot()
 assert.ok(before.count>0 && before.references>0,'Seed synthetic receipts before the populated restart regression')
 payload=await getPayload({config})
 assert.deepEqual(await snapshot(),before,'Payload local schema push must retain every receipt reference and approval eligibility')
 assert.equal((await db.query("SELECT count(*)::int n FROM payments WHERE approval_eligible")).rows[0].n>0,true)
 console.log('PASS populated development schema-push restart retains all payment references and approval eligibility without deletion prompts')
 }
}finally{
 if(payload)await payload.destroy()
 await db.end()
}
