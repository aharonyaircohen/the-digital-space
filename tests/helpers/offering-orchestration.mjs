import test,{mock} from 'node:test'
import assert from 'node:assert/strict'
import {growHash} from '../../grow/token.ts'

// Synthetic reference transport only. This is deliberately not a Grow adapter.
// A receipt's transaction identifies a test fixture; no metadata support is assumed.
mock.method(globalThis,'fetch',()=>{throw new Error('Network calls forbidden in offline offering proof')})
const references=new Map()
mock.module(new URL('../../offering/provider.ts',import.meta.url).href,{namedExports:{
 correlationReady:true,
 checkoutProviderUrl:(url,id)=>`${url}?syntheticIntent=${id}`,
 providerReference:receipt=>references.get(receipt.transaction)??{kind:'missing'},
}})
const {createCheckoutIntent,reconcileOffering}=await import('../../offering/store.ts')
const {intakeGrow,processGrowPayment}=await import('../../grow/intake.ts')
const {verifyOfferingReceipt}=await import('../../offering/verification.ts')
const {inTransaction}=await import('../../database/transaction.ts')
const token='a'.repeat(64)
const policy={wording:'Approved safety snapshot',wordingVersion:'safety-v1',marketingWording:'Approved marketing snapshot',marketingWordingVersion:'marketing-v1'}
const fields={firstName:'Synthetic',lastName:'Learner',email:'buyer@example.invalid',phone:null,scholarshipCode:null,marketingOptIn:true}
const input={slug:'synthetic-course',fields,revision:'approved-v1',ip:'127.0.0.42'}

/** Strict SQL seam: unexpected SQL fails. Transactions/savepoints snapshot state so
 * injected failures prove that the real transaction wrapper rolls back writes.
 * This does not claim PostgreSQL constraint, lock or concurrency verification.
 */
function fixture(){
 let state={course:{id:42,title:'Synthetic',slug:input.slug,commerce_reconciled:true,commerce_price_minor:52000,commerce_currency:'ILS',commerce_grow_page_id:'page',commerce_grow_page_url:'https://pay.grow.link/synthetic',commerce_registration_mode:'open',commerce_revision:4,commerce_verification_policy:'intentRequired',landing_enabled:true,landing_published:true,landing_consent_revision:input.revision},policy:structuredClone(policy),attempts:[],consents:[],intents:[],inboxes:[],payments:[],users:[],enrollments:[],history:[{id:1,policy:'intentRequired',expected_page_id:'page',expected_price_minor:'52000',effective_at:'2026-01-01T00:00:00Z'}],journal:null}
 let transaction,savepoint
 const calls=[]
 let failAt
 const db={
  get state(){return state},calls,released:0,
  fail(sql){failAt=sql},
  async connect(){return db},release(){db.released++},
  async query(sql,args=[]){
   const q=sql.replace(/\s+/g,' ').trim();calls.push(q)
   if(failAt&&q.includes(failAt))throw new Error('injected database failure')
   const rows=(...values)=>({rows:values})
   if(q==='BEGIN'){assert.equal(transaction,undefined);transaction=structuredClone(state);return rows()}
   if(q==='COMMIT'){transaction=undefined;return rows()}
   if(q==='ROLLBACK'){state=transaction;transaction=undefined;return rows()}
   if(q==='SAVEPOINT grow_enrollment'){savepoint=structuredClone(state);return rows()}
   if(q==='ROLLBACK TO SAVEPOINT grow_enrollment'){state=savepoint;return rows()}
   if(q==='RELEASE SAVEPOINT grow_enrollment'){savepoint=undefined;return rows()}
   if(q.startsWith('SELECT pg_advisory_xact_lock'))return rows()
   if(q.startsWith('SELECT count(*)::text n FROM offering_attempts'))return rows({n:String(state.attempts.length)})
   if(q.startsWith('INSERT INTO offering_attempts')){state.attempts.push(args);return rows()}
   if(q.startsWith('SELECT mode FROM course_registration_policies'))return rows()
   if(q.startsWith('SELECT id FROM registration_offerings'))return rows()
   if(q.startsWith('SELECT * FROM courses WHERE slug='))return args[0]===state.course.slug?rows(structuredClone(state.course)):rows()
   if(q.startsWith('SELECT snapshot FROM offering_policies'))return args[0]===input.revision?rows({snapshot:structuredClone(state.policy)}):rows()
   if(q.startsWith('INSERT INTO course_consents')){const consent={id:state.consents.length+1,values:structuredClone(args)};state.consents.push(consent);return rows({id:consent.id})}
   if(q.startsWith('INSERT INTO checkout_intents')){
    const [id,course_id,commercial_revision,price_minor,expected_page_id,consent_id,consent_revision,snapshot,screening_id,screening_policy,login_email]=args
    state.intents.push({id,course_id,commercial_revision,price_minor,expected_page_id,consent_id,consent_revision,consent_snapshot:JSON.parse(snapshot),screening_id,screening_policy,login_email,expires_at:new Date(Date.now()+1800000).toISOString(),status:'created',payment_id:null})
    return rows()
   }
   if(q.startsWith('SELECT id,grow_webhook_token_hash FROM courses'))return args[0]===growHash(token)?rows({id:42,grow_webhook_token_hash:args[0]}):rows()
   if(q.startsWith('INSERT INTO webhook_inbox')){
    if(state.inboxes.some(i=>i.event===args[0]))return rows()
    const inbox={id:state.inboxes.length+1,event:args[0],payload:JSON.parse(args[1])};state.inboxes.push(inbox);return rows(structuredClone(inbox))
   }
   if(q.startsWith('SELECT id,course_id,user_id,login_email,approve_status,outcome FROM payments')){const previous=state.payments.find(p=>p.inbox_id===args[0]);return previous?rows(structuredClone(previous)):rows()}
   if(q.startsWith('SELECT id,grow_expected_sum AS expected_sum'))return args[0]===42?rows({id:42,expected_sum:'520',page_id:'page'}):rows()
   if(q.startsWith('SELECT * FROM checkout_intents')){const intent=state.intents.find(i=>i.id===args[0]);return intent?rows(structuredClone(intent)):rows()}
   if(q.startsWith('SELECT commerce_verification_policy FROM courses'))return rows({commerce_verification_policy:state.course.commerce_verification_policy})
   if(q.startsWith('SELECT id,policy,expected_page_id,expected_price_minor FROM offering_policy_history')){const history=state.history.filter(h=>h.effective_at<=args[1]).at(-1);return history?rows(structuredClone(history)):rows()}
   if(q.includes('FROM users WHERE lower(btrim(email))=$1')){const user=state.users.find(u=>u.email===args[0]);return user?rows({...structuredClone(user),external_ids_smoove_id:null,external_ids_brevo_id:null,external_ids_payment_customer_id:null}):rows()}
   if(q.startsWith('SELECT course_id FROM enrollments'))return {rows:state.enrollments.filter(e=>e.user_id===args[0]).map(e=>({course_id:e.course_id}))}
   if(q.startsWith('INSERT INTO users')){
    const [name,source,phone,marketingConsent,marketingConsentAt,,,,email]=args
    const user={id:state.users.length+1,name,source,phone,marketingConsent,marketingConsentAt,email,role:'learner',disabled:false};state.users.push(user);return rows({id:user.id})
   }
   if(q.startsWith('UPDATE users SET name=')){
    Object.assign(state.users.find(u=>u.id===args[8]),{name:args[0],source:args[1],phone:args[2],marketingConsent:args[3],marketingConsentAt:args[4]});return rows()
   }
   if(q.startsWith('INSERT INTO enrollments')){
    for(const course_id of args[1])state.enrollments.push({user_id:args[0],course_id})
    return {rows:args[1].map(course_id=>({course_id}))}
   }
   if(q.startsWith('INSERT INTO payments')){
    const payment={id:state.payments.length+1,inbox_id:args[0],transaction_id:args[1],login_email:args[13],course_id:args[14],user_id:args[15],outcome:args[17],review_reason:args[18],approve_status:args[19]};state.payments.push(payment);return rows({id:payment.id})
   }
   if(q.startsWith('UPDATE payments SET verification_version=')){
    Object.assign(state.payments.find(p=>p.id===args[0]),{verification_version:args[1],evaluated_price_minor:args[2],policy_history_id:args[3],checkout_intent_id:args[4]});return rows()
   }
   if(q.startsWith('UPDATE checkout_intents SET status=')){
    const intent=state.intents.find(i=>i.id===args[0]);if(intent.status!=='paid')Object.assign(intent,{status:args[1],payment_id:args[2]});return rows()
   }
   if(q.startsWith('UPDATE webhook_inbox SET status=')){Object.assign(state.inboxes.find(i=>i.id===args[0]),{status:args[1],error:args[2]});return rows()}
   if(q.startsWith('SELECT id,commerce_reconciled FROM courses WHERE id='))return rows({id:42})
   if(q.startsWith('SELECT id,manifest FROM offering_approved_manifests'))return rows()
   if(q.startsWith('SELECT * FROM offering_migration_journal'))return state.journal?rows(structuredClone(state.journal)):rows()
   if(q.startsWith("SELECT set_config('offering.reconcile'"))return rows()
   if(q.startsWith('UPDATE offering_migration_journal SET original_effective_config=')){Object.assign(state.journal,{original_effective_config:JSON.parse(args[1]),reconciliation:JSON.parse(args[2])});return rows()}
   if(q.startsWith('UPDATE courses SET commerce_price_minor=')){Object.assign(state.course,{commerce_price_minor:args[1],commerce_registration_mode:'closed',commerce_reconciled:true});return rows()}
   throw new Error(`Unexpected SQL: ${q}`)
  },
 }
 return db
}
async function checkout(db){
 const result=await createCheckoutIntent(db,input)
 assert.equal(result.ok,true)
 assert.equal(new URL(result.url).searchParams.get('syntheticIntent'),result.intentId)
 return result.intentId
}
function body(transaction,changes={}){
 return Buffer.from(JSON.stringify({data:{transactionId:transaction,statusCode:'2',sum:'520.00',paymentLinkProcessId:'page',payerEmail:'untrusted@example.invalid',fullName:'Synthetic Learner',...changes}}))
}
async function receive(db,id,transaction='synthetic-paid',changes={}){
 references.set(transaction,{kind:'verified',id})
 return intakeGrow(db,token,body(transaction,changes),'application/json')
}

test('real checkout creates correlated consent/intent, then intake consumes pinned evidence despite later closure and price change',async()=>{
 const db=fixture(),id=await checkout(db),intent=structuredClone(db.state.intents[0])
 assert.equal(db.state.consents.length,1)
 assert.deepEqual(db.state.consents[0].values,[fields.firstName,fields.lastName,fields.email,null,42,input.slug,policy.wordingVersion,policy.wording,true,policy.marketingWordingVersion,policy.marketingWording,null])
 assert.deepEqual(intent.consent_snapshot,{...policy,marketingOptIn:true})
 assert.equal(intent.price_minor,52000);assert.equal(intent.commercial_revision,4);assert.equal(intent.consent_id,1)
 assert.equal(intent.expected_page_id,'page');assert.equal(intent.consent_revision,input.revision)
 db.state.policy.wording='Later approved wording'
 Object.assign(db.state.course,{commerce_registration_mode:'closed',commerce_price_minor:99000})
 assert.equal(await receive(db,id),'processed')
 assert.equal(db.state.intents[0].status,'paid');assert.equal(db.state.intents[0].payment_id,1)
 assert.deepEqual(db.state.intents[0].consent_snapshot,intent.consent_snapshot)
 assert.deepEqual(db.state.enrollments,[{user_id:1,course_id:42}])
 assert.equal(db.state.users[0].email,fields.email,'immutable intent owns login identity')
 assert.equal(db.state.users[0].marketingConsent,false,'checkout opt-in never promotes account consent')
 assert.equal(db.state.payments[0].verification_version,'intent-v1')
 assert.equal(db.state.payments[0].evaluated_price_minor,52000)
 assert.equal(db.state.payments[0].checkout_intent_id,id)
 assert.equal(await receive(db,id),'duplicate')
 assert.equal(await receive(db,id,'second-transaction'),'needs_review','another transaction cannot reuse consumed intent')
 assert.equal(db.state.payments[1].review_reason,'intent_already_used')
 assert.equal(db.state.payments.length,2);assert.equal(db.state.enrollments.length,1)
 assert.equal(db.state.intents[0].payment_id,1)
 assert.ok(db.calls.includes('COMMIT'));assert.equal(db.released,4)
})

test('wrong amount, page, course, expiry or missing evidence cannot grant enrollment',async t=>{
 for(const [name,mutate,changes,reason]of [
  ['amount',()=>{},{sum:'519.99'},'sum_mismatch'],
  ['page',()=>{},{paymentLinkProcessId:'wrong'},'page_mismatch'],
  ['course',i=>{i.course_id=43},{},'course_mismatch'],
  ['expiry',i=>{i.expires_at='2020-01-01T00:00:00Z'},{},'intent_expired'],
  ['consent',i=>{i.consent_snapshot=null},{},'evidence_missing'],
  ['screening',i=>{i.screening_policy='required';i.screening_id=null},{},'evidence_missing'],
 ])await t.test(name,async()=>{
  const db=fixture(),id=await checkout(db);mutate(db.state.intents[0])
  assert.equal(await receive(db,id,`reject-${name}`,changes),'needs_review')
  assert.equal(db.state.payments[0].review_reason,reason)
  assert.equal(db.state.enrollments.length,0);assert.equal(db.state.users.length,0)
  assert.equal(db.state.intents[0].status,'review')
 })
})

test('missing, unknown and ambiguous references cannot downgrade intentRequired; ambiguity also rejects legacy',async()=>{
 for(const kind of ['missing','ambiguous','verified']){
  const db=fixture();references.set(`ref-${kind}`,kind==='verified'?{kind,id:'absent'}:{kind})
  assert.equal(await intakeGrow(db,token,body(`ref-${kind}`),'application/json'),'needs_review')
  assert.equal(db.state.payments[0].review_reason,'missing_reference');assert.equal(db.state.enrollments.length,0)
 }
 const db=fixture();db.state.history[0].policy='legacyGrandfathered'
 references.set('ambiguous-legacy',{kind:'ambiguous'})
 assert.equal(await intakeGrow(db,token,body('ambiguous-legacy'),'application/json'),'needs_review')
 assert.equal(db.state.payments[0].review_reason,'missing_reference')
})

test('legacy late receipts use persisted inbox time, never an asserted payment date',async()=>{
 const db=fixture()
 db.state.history=[{id:1,policy:'legacyGrandfathered',expected_page_id:'old-page',expected_price_minor:'550',effective_at:'2020-01-01T00:00:00Z'},
  {id:2,policy:'intentRequired',expected_page_id:'page',expected_price_minor:'52000',effective_at:'2026-12-01T00:00:00Z'}]
 const receipt={transaction:'legacy-persisted',paid:true,loginEmail:fields.email,payerName:'Synthetic Learner',pageId:'old-page',sum:'5.50'}
 const inbox={id:1,payload:{courseId:42,receivedAt:'2026-11-30T23:59:59Z',grow:receipt}}
 db.state.inboxes.push(inbox)
 assert.equal(await inTransaction(db,tx=>processGrowPayment(tx,inbox)),'processed')
 assert.equal(db.state.payments[0].verification_version,'legacy-pinned-v1');assert.equal(db.state.payments[0].policy_history_id,1)
 assert.equal(await intakeGrow(db,token,body('newly-arrived-legacy',{sum:'5.50',paymentLinkProcessId:'old-page',paymentDate:'2020-01-01'}),'application/json'),'needs_review')
 assert.equal(db.state.payments[1].review_reason,'missing_reference');assert.equal(db.state.enrollments.length,1)
 references.set('legacy-direct',{kind:'missing'})
 const result=await inTransaction(db,tx=>verifyOfferingReceipt(tx,42,{...receipt,transaction:'legacy-direct'},'2026-12-01T00:00:00Z'))
 assert.equal(result.reason,'missing_reference','cutover boundary is inclusive')
})

test('unpaid/refund status and disabled learners do not consume an intent as paid',async()=>{
 const unpaid=fixture(),id=await checkout(unpaid)
 assert.equal(await receive(unpaid,id,'synthetic-refund',{statusCode:'3'}),'ignored_not_paid')
 assert.equal(unpaid.state.intents[0].status,'created');assert.equal(unpaid.state.intents[0].payment_id,null)
 assert.equal(unpaid.state.enrollments.length,0)
 const disabled=fixture(),disabledId=await checkout(disabled)
 disabled.state.users.push({id:1,email:fields.email,role:'learner',disabled:true,name:'Synthetic Learner',source:'payment_webhook',phone:null,marketingConsent:false,marketingConsentAt:null})
 assert.equal(await receive(disabled,disabledId,'disabled-user'),'needs_review')
 assert.equal(disabled.state.payments[0].review_reason,'learner_disabled')
 assert.equal(disabled.state.intents[0].status,'review');assert.equal(disabled.state.users[0].disabled,true)
 assert.equal(disabled.state.users[0].marketingConsent,false)
 // Current service may retain an enrollment row for a disabled account. Account
 // disability remains authoritative; this test deliberately asserts the outcome.
})

test('checkout coupon, stale policy and closure cannot create paid evidence',async()=>{
 for(const change of [i=>{i.fields={...fields,scholarshipCode:'SYNTHETIC-FULL'}},i=>{i.revision='stale'}]){
  const db=fixture(),request=structuredClone(input);change(request)
  assert.deepEqual(await createCheckoutIntent(db,request),{ok:false,reason:'unavailable'})
  assert.equal(db.state.consents.length,0);assert.equal(db.state.intents.length,0)
 }
 const db=fixture();db.state.course.commerce_registration_mode='closed'
 assert.equal((await createCheckoutIntent(db,input)).ok,false)
 assert.equal(db.state.consents.length,0);assert.equal(db.state.intents.length,0)
})

test('database failures roll back consent/intent creation and receipt enrollment/consumption atomically',async()=>{
 const checkoutDb=fixture();checkoutDb.fail('INSERT INTO checkout_intents')
 await assert.rejects(createCheckoutIntent(checkoutDb,input),/injected database failure/)
 assert.equal(checkoutDb.state.consents.length,0);assert.equal(checkoutDb.state.intents.length,0);assert.equal(checkoutDb.state.attempts.length,0)
 assert.equal(checkoutDb.calls.at(-1),'ROLLBACK');assert.equal(checkoutDb.released,1)
 for(const failure of ['INSERT INTO payments','UPDATE checkout_intents SET status=','UPDATE webhook_inbox SET status=']){
  const db=fixture(),id=await checkout(db),before=structuredClone(db.state);db.fail(failure)
  await assert.rejects(receive(db,id,`rollback-${failure.split(' ')[0]}`),/injected database failure/)
  assert.deepEqual(db.state,before)
  assert.equal(db.calls.at(-1),'ROLLBACK');assert.equal(db.released,2)
 }
})

test('three-way price reconciliation requires all captured hashes, retains disagreement and explicitly leaves closed',async()=>{
 const journal={prices:{verification:'5.50',landing:'6.00',journey:'7.00'},hashes:{verification:'v',landing:'l',journey:'j'},reconciliation:null}
 const manifest={courseId:42,actor:'synthetic-reviewer',approvalReference:'synthetic-reviewed-three-way-decision',hashes:{...journal.hashes},priceMinor:600,growPageId:'page',growPageUrl:'https://pay.grow.link/synthetic',effectiveConfig:{registrationOpen:false},policy:'intentRequired'}
 for(const authority of ['verification','landing','journey']){
  const db=fixture();db.state.journal=structuredClone(journal)
  await assert.rejects(reconcileOffering(db,{...manifest,hashes:{...manifest.hashes,[authority]:'stale'}}),/Unreviewed or stale manifest/)
  assert.equal(db.state.course.commerce_price_minor,52000);assert.equal(db.state.journal.reconciliation,null)
 }
 const db=fixture();db.state.journal=structuredClone(journal)
 await reconcileOffering(db,manifest)
 assert.deepEqual(db.state.journal.prices,journal.prices,'all three disagreeing source prices remain evidence')
 assert.deepEqual(db.state.journal.reconciliation,manifest)
 assert.deepEqual(db.state.journal.original_effective_config,manifest.effectiveConfig)
 assert.equal(db.state.course.commerce_price_minor,600,'reviewed decision, not inferred equality or first source')
 assert.equal(db.state.course.commerce_registration_mode,'closed')
 await assert.rejects(reconcileOffering(db,manifest),/Unreviewed or stale manifest/)
})
