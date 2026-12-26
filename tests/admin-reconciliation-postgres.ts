import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import {getPayload} from 'payload'
import config from '../payload.config'
import {reconciliationStatus,syncCourseWaitlist} from '../offering/admin-sync.ts'
import {saveConfiguration} from '../waitlist/postgres.ts'
import {reconcileOffering} from '../offering/store.ts'
import type {Reconciliation} from '../offering/store.ts'
import {verifyOfferingReceipt} from '../offering/verification.ts'
import {growNotification} from '../grow/notification.ts'
import {inTransaction} from '../database/transaction.ts'

const database=new URL(process.env.DATABASE_URL!)
assert.equal(process.env.APP_ENV,'local');assert.equal(database.hostname,'127.0.0.1');assert.equal(database.port,'55481');assert.equal(database.pathname,'/admin_reconcile');assert.equal(process.env.EMAIL_SENDING_ENABLED,'false')
const payload=await getPayload({config}),pool=payload.db.pool
const evidence=process.env.ADMIN_RECONCILIATION_EVIDENCE!
assert.ok(evidence)
const proof:Record<string,unknown>={}
try {
 await pool.query("SELECT setval(pg_get_serial_sequence('courses','id'),greatest((SELECT coalesce(max(id),0) FROM courses),31000)); SELECT setval(pg_get_serial_sequence('users','id'),greatest((SELECT coalesce(max(id),0) FROM users),31000))")
 const suffix=Date.now().toString(36)
 const password='Synthetic-reconcile-fixture-42!'
 const user=async(role:'admin'|'learner',disabled=false)=>payload.create({collection:'users',data:{email:`${role}-${disabled}-${suffix}@example.invalid`,password,role,disabled,testUser:true,name:'Synthetic operator'}})
 const admin=await user('admin'),learner=await user('learner'),disabled=await user('admin',true)
 const makeCourse=async(label:string)=>payload.create({collection:'courses',data:{title:'תוכן בדיקה '+label,slug:'issue31-sync-'+label+'-'+suffix,format:'document',state:'draft',landing:{enabled:true,published:true,lead:'תוכן ציבורי שמור',heroTitle:'בדיקה'}}})
 const configure=async(id:number)=>saveConfiguration(pool,id,admin.id,{headline:'כותרת שמורה',shortDescription:'תיאור שמור',confirmationMessage:'הודעה שמורה',wordingVersion:'sync-fixture-v1',expectedRevision:0})
 const course=await makeCourse('new'),other=await makeCourse('other'),blocked=await makeCourse('blocked')
 await configure(course.id);await configure(other.id)
 const baselineTables=['enrollments','payments','email_sends','domain_events','webhook_inbox','coupon_redemptions','course_cohorts']
 const untouched=async()=>Object.fromEntries(await Promise.all(baselineTables.map(async table=>[table,(await pool.query('SELECT count(*)::int n FROM '+table)).rows[0].n])))
 const initialCounts=await untouched()
 const snapshot=async(id:number)=>({course:(await pool.query('SELECT * FROM courses WHERE id=$1',[id])).rows[0],policy:(await pool.query('SELECT * FROM course_registration_policies WHERE course_id=$1',[id])).rows[0],history:(await pool.query('SELECT * FROM offering_policy_history WHERE course_id=$1 ORDER BY revision',[id])).rows})
 const initial=await reconciliationStatus(pool,course.id)
 assert.equal(initial.reconciled,true);assert.equal(initial.policyMode,null);assert.equal(initial.eligible,true,JSON.stringify(initial.blockers))
 const input={slug:course.slug,expectedVersion:initial.version}
 const results=await Promise.all([syncCourseWaitlist(pool,course.id,admin.id,input,'parallel-1'),syncCourseWaitlist(pool,course.id,admin.id,input,'parallel-2')])
 assert.deepEqual(results.map(r=>r.changed).sort(),[false,true])
 assert.equal(results.every(r=>r.status.effectiveActive),true)
 const after=await snapshot(course.id)
 const repeat=await syncCourseWaitlist(pool,course.id,admin.id,input,'repeat')
 assert.equal(repeat.changed,false);assert.deepEqual(await snapshot(course.id),after)
 proof.newCourseAndConcurrency='One absent-policy transition, then stable no-op with stale original version; revisions, history and timestamps unchanged'
 await assert.rejects(()=>syncCourseWaitlist(pool,course.id,admin.id,{...input,slug:other.slug},'mismatch'),e=>(e as {code:string}).code==='slug_mismatch')
 const stale=await reconciliationStatus(pool,other.id)
 await pool.query('UPDATE courses SET registration_paused=true WHERE id=$1',[other.id])
 await assert.rejects(()=>syncCourseWaitlist(pool,other.id,admin.id,{slug:other.slug,expectedVersion:stale.version},'paused'))
 await pool.query('UPDATE courses SET registration_paused=false WHERE id=$1',[other.id])
 await pool.query("UPDATE courses SET landing_hero_title='Changed fixture' WHERE id=$1",[other.id])
 await assert.rejects(()=>syncCourseWaitlist(pool,other.id,admin.id,{slug:other.slug,expectedVersion:stale.version},'stale'),e=>(e as {code:string}).code==='stale_state')
 assert.equal((await reconciliationStatus(pool,blocked.id)).blockers.includes('configuration_required'),true)
 // Projection drift is repaired only by the same validated policy transition.
 const driftConnection=await pool.connect()
 try {await driftConnection.query('BEGIN');await driftConnection.query("SELECT set_config('waitlist.command','authorized',true)");await driftConnection.query("UPDATE courses SET commerce_registration_mode='closed',interest_form_open=true WHERE id=$1",[course.id]);await driftConnection.query('COMMIT')}finally{driftConnection.release()}
 const drift=await reconciliationStatus(pool,course.id)
 assert.equal((await syncCourseWaitlist(pool,course.id,admin.id,{slug:course.slug,expectedVersion:drift.version},'drift')).changed,true)
 assert.equal(Number((await snapshot(course.id)).policy.revision),Number(after.policy.revision)+1)
 proof.driftAndConflicts='Paused/missing configuration/stale edit/mismatched slug fail closed; shared transition repairs projection drift'
 // Owned fixture predates offering guards. This DDL never reaches live data.
 const legacyConnection=await pool.connect()
 let legacy:{id:number;slug:string}
 const hashes={verification:'a'.repeat(64),landing:'b'.repeat(64),journey:'c'.repeat(64)}
 try {
  await legacyConnection.query('BEGIN')
  await legacyConnection.query('ALTER TABLE courses DISABLE TRIGGER offering_course_guard')
  legacy=(await legacyConnection.query("INSERT INTO courses(title,slug,format,state,commerce_reconciled,commerce_revision,landing_enabled,landing_published) VALUES('Synthetic legacy',$1,'document','draft',false,0,true,true) RETURNING id,slug",['issue31-sync-legacy-'+suffix])).rows[0]
  await legacyConnection.query('ALTER TABLE courses ENABLE TRIGGER offering_course_guard')
  await legacyConnection.query('INSERT INTO offering_migration_journal(course_id,original_course,prices,hashes) VALUES($1,$2,$3,$4)',[legacy.id,JSON.stringify({title:'Synthetic legacy'}),JSON.stringify({verification:'520.00'}),JSON.stringify(hashes)])
  await legacyConnection.query('COMMIT')
 } catch(e){await legacyConnection.query('ROLLBACK');throw e}finally{legacyConnection.release()}
 await configure(legacy!.id)
 assert.equal((await reconciliationStatus(pool,legacy!.id)).blockers.includes('evidence_required'),true)
 const manifest={courseId:legacy!.id,actor:'Synthetic reviewer',approvalReference:'owned-fixture-review',hashes,priceMinor:52000,growPageId:'fixture-page',growPageUrl:'https://pay.grow.link/synthetic',effectiveConfig:{source:'owned-fixture'},policy:'intentRequired' as const}
 // Invalid immutable evidence must never occupy the unique course slot.
 for (const field of ['courseId','actor','approvalReference']) {
  const invalid=field==='courseId'?[null,String(legacy!.id),true,{},[],legacy!.id+0.5]:[null,1,true,{},[],'','   ']
  for (const value of invalid) {
   await assert.rejects(()=>pool.query('INSERT INTO offering_approved_manifests(course_id,manifest) VALUES($1,$2)',[legacy!.id,JSON.stringify({...manifest,[field]:value})]),e=>(e as {code:string}).code==='23514')
  }
  const missing={...manifest} as Record<string,unknown>
  delete missing[field]
  await assert.rejects(()=>pool.query('INSERT INTO offering_approved_manifests(course_id,manifest) VALUES($1,$2)',[legacy!.id,JSON.stringify(missing)]),e=>(e as {code:string}).code==='23514')
 }
 proof.invalidEvidence='JSON null, missing keys, wrong types, fractional course IDs and blank attribution rejected before immutable insertion'
 await pool.query('INSERT INTO offering_approved_manifests(course_id,manifest) VALUES($1,$2)',[legacy!.id,JSON.stringify(manifest)])
 const legacyState=await reconciliationStatus(pool,legacy!.id)
 assert.equal(legacyState.eligible,true)
 const legacyInput={slug:legacy!.slug,expectedVersion:legacyState.version}
 // Transaction failure injection uses a pool seam against REAL PostgreSQL.
 function failingPool(marker:string) {
  return {connect:async()=>{
   const connection=await pool.connect()
   return {query:async(sql:string,args?:unknown[])=>{if(sql.includes(marker)||(marker==='final_success_audit'&&args?.[2]==='offering_waitlist_sync'))throw new Error('Owned rollback injection');return connection.query(sql,args)},release:()=>connection.release()}
  }} as typeof pool
 }
 const original=await snapshot(legacy!.id)
 for(const marker of ['INSERT INTO course_registration_policies','INSERT INTO waitlist_command_audit','final_success_audit']) {
  await assert.rejects(()=>syncCourseWaitlist(failingPool(marker),legacy!.id,admin.id,legacyInput,'rollback'))
  assert.deepEqual(await snapshot(legacy!.id),original)
  assert.equal((await pool.query('SELECT reconciliation FROM offering_migration_journal WHERE course_id=$1',[legacy!.id])).rows[0].reconciliation,null)
 }
 assert.equal((await syncCourseWaitlist(pool,legacy!.id,admin.id,legacyInput,'legacy-first')).changed,true)
 const retained=(await pool.query('SELECT * FROM offering_migration_journal WHERE course_id=$1',[legacy!.id])).rows[0]
 assert.deepEqual(retained.hashes,hashes);assert.deepEqual(retained.reconciliation,manifest)
 assert.equal((await syncCourseWaitlist(pool,legacy!.id,admin.id,legacyInput,'legacy-repeat')).changed,false)
 await assert.rejects(()=>reconcileOffering(pool,manifest))
 await assert.rejects(()=>pool.query('UPDATE offering_approved_manifests SET approved_at=now() WHERE course_id=$1',[legacy!.id]))
 proof.legacy='Reviewed evidence reconciled exactly once; standalone repeat still rejects; policy/audit injection rolls all writes back with real triggers'
 // Each immutable evidence variant owns a separate legacy fixture.
 const ownedLegacy=async(label:string,prices:unknown,journalHashes:unknown=hashes,approved:Record<string,unknown>={},insertApproved=true,originalCourse:Record<string,unknown>={grow_page_id:null},originalEffectiveConfig:Record<string,unknown>|null=null)=>{
  const db=await pool.connect()
  let row:{id:number;slug:string}
  try {
   await db.query('BEGIN')
   await db.query('ALTER TABLE courses DISABLE TRIGGER offering_course_guard')
   row=(await db.query("INSERT INTO courses(title,slug,format,state,commerce_reconciled,commerce_revision,landing_enabled,landing_published,commerce_verification_policy) VALUES('Synthetic null legacy',$1,'document','draft',false,0,true,true,'legacyGrandfathered') RETURNING id,slug",['null-'+label.toLowerCase()+'-'+suffix])).rows[0]
   await db.query('ALTER TABLE courses ENABLE TRIGGER offering_course_guard')
   await db.query('INSERT INTO offering_migration_journal(course_id,original_course,prices,hashes,original_effective_config) VALUES($1,$2,$3,$4,$5)',[row.id,JSON.stringify(originalCourse),JSON.stringify(prices),JSON.stringify(journalHashes),originalEffectiveConfig===null?null:JSON.stringify(originalEffectiveConfig)])
   await db.query('COMMIT')
  }catch(e){await db.query('ROLLBACK');throw e}finally{db.release()}
  await configure(row!.id)
  const reviewed={...manifest,courseId:row!.id,...approved}
  if(insertApproved)await pool.query('INSERT INTO offering_approved_manifests(course_id,manifest) VALUES($1,$2)',[row!.id,JSON.stringify(reviewed)])
  return {...row!,manifest:reviewed as Reconciliation}
 }
 const fullSnapshot=async(id:number)=>({...await snapshot(id),journal:(await pool.query('SELECT * FROM offering_migration_journal WHERE course_id=$1',[id])).rows[0],audit:(await pool.query('SELECT * FROM waitlist_command_audit WHERE course_id=$1 ORDER BY id',[id])).rows})
 for(const policy of ['legacyGrandfathered','intentRequired'] as const) {
  const fixture=await ownedLegacy(policy,{verification:null},hashes,{policy})
  const before=await fullSnapshot(fixture.id)
  assert.equal(before.journal.original_course.grow_page_id,null)
  assert.equal(before.journal.original_effective_config,null)
  const status=await reconciliationStatus(pool,fixture.id)
  assert.equal(status.eligible,true)
  const request={slug:fixture.slug,expectedVersion:status.version}
  await assert.rejects(()=>syncCourseWaitlist(failingPool('final_success_audit'),fixture.id,admin.id,request,'null-rollback'))
  assert.deepEqual(await fullSnapshot(fixture.id),before)
  assert.equal((await syncCourseWaitlist(pool,fixture.id,admin.id,request,'null-success')).changed,true)
  const after=await fullSnapshot(fixture.id)
  assert.equal(Number(after.course.commerce_price_minor),fixture.manifest.priceMinor)
  assert.equal(after.course.commerce_grow_page_id,fixture.manifest.growPageId)
  assert.equal(after.course.grow_page_id,fixture.manifest.growPageId)
  assert.equal(after.course.commerce_grow_page_url,fixture.manifest.growPageUrl)
  assert.equal(after.course.commerce_verification_policy,policy)
  assert.deepEqual(after.journal.prices,before.journal.prices)
  assert.deepEqual(after.journal.hashes,before.journal.hashes)
  assert.deepEqual(after.journal.original_effective_config,fixture.manifest.effectiveConfig)
  assert.deepEqual(after.journal.reconciliation,fixture.manifest)
  assert.ok(after.history.length>before.history.length)
  assert.ok(after.audit.length>before.audit.length)
  const stable=await snapshot(fixture.id)
  assert.equal((await syncCourseWaitlist(pool,fixture.id,admin.id,request,'null-repeat')).changed,false)
  assert.deepEqual(await snapshot(fixture.id),stable)
  await assert.rejects(()=>reconcileOffering(pool,fixture.manifest))
 }
 // Only explicitly captured legacy null projections may stay null.
 const nullFields={policy:'legacyGrandfathered',growPageId:null,effectiveConfig:null}
 const nullable=await ownedLegacy('null-fields',{verification:null},hashes,nullFields)
 const nullableBefore=await fullSnapshot(nullable.id)
 const nullableStatus=await reconciliationStatus(pool,nullable.id)
 assert.equal(nullableStatus.eligible,true)
 const nullableInput={slug:nullable.slug,expectedVersion:nullableStatus.version}
 for(const marker of ['INSERT INTO course_registration_policies','INSERT INTO waitlist_command_audit','final_success_audit']) {
  await assert.rejects(()=>syncCourseWaitlist(failingPool(marker),nullable.id,admin.id,nullableInput,'nullable-rollback'))
  assert.deepEqual(await fullSnapshot(nullable.id),nullableBefore)
 }
 assert.equal((await syncCourseWaitlist(pool,nullable.id,admin.id,nullableInput,'nullable-success')).changed,true)
 const nullableAfter=await fullSnapshot(nullable.id)
 assert.equal(nullableAfter.course.commerce_reconciled,true)
 assert.equal(Number(nullableAfter.course.commerce_price_minor),52000)
 assert.equal(nullableAfter.course.commerce_grow_page_id,null)
 assert.equal(nullableAfter.course.grow_page_id,null)
 assert.equal(nullableAfter.policy.mode,'waitlist')
 assert.equal(nullableAfter.journal.original_effective_config,null)
 assert.deepEqual(nullableAfter.journal.reconciliation,nullable.manifest)
 assert.equal((await pool.query('SELECT original_effective_config IS NULL AS sql_null FROM offering_migration_journal WHERE course_id=$1',[nullable.id])).rows[0].sql_null,true)
 assert.ok(nullableAfter.history.length>0)
 assert.equal(nullableAfter.history.at(-1).expected_page_id,null)
 assert.equal(nullableAfter.history.at(-1).policy,'legacyGrandfathered')
 const receivedAt=(await pool.query('SELECT clock_timestamp() AS time')).rows[0].time.toISOString()
 const {receipt}=growNotification({data:{transactionId:'nullable-receipt',statusCode:'2',sum:'520.00',payerEmail:'receipt@example.invalid'}})
 const verification=await inTransaction(pool,db=>verifyOfferingReceipt(db,nullable.id,receipt,receivedAt))
 assert.equal(verification.reason,'evidence_missing')
 assert.equal(String(verification.historyId),String(nullableAfter.history.at(-1).id))
 assert.equal((await syncCourseWaitlist(pool,nullable.id,admin.id,nullableInput,'nullable-repeat')).changed,false)
 assert.deepEqual(await snapshot(nullable.id),{course:nullableAfter.course,policy:nullableAfter.policy,history:nullableAfter.history})
 await assert.rejects(()=>reconcileOffering(pool,nullable.manifest))
 for(const price of [null,'520.00']) {
  for(const [label,originalCourse,originalConfig] of [
   ['page',{grow_page_id:'real-page'},null],
   ['page-missing',{},null],
   ['config',{grow_page_id:null},{a:1}],
  ] as const) {
   const fixture=await ownedLegacy('conflict-'+label+'-'+(price===null?'null':'numeric'),{verification:price},hashes,nullFields,true,originalCourse,originalConfig)
   const before=await fullSnapshot(fixture.id)
   const status=await reconciliationStatus(pool,fixture.id)
   assert.equal(status.eligible,false)
   assert.ok(status.blockers.includes('evidence_conflict'))
   await assert.rejects(()=>syncCourseWaitlist(pool,fixture.id,admin.id,{slug:fixture.slug,expectedVersion:status.version},'null-conflict'),e=>(e as {code:string}).code==='evidence_conflict')
   await assert.rejects(()=>reconcileOffering(pool,fixture.manifest))
   assert.deepEqual(await fullSnapshot(fixture.id),before)
  }
 }
 for(const field of ['growPageId','effectiveConfig']) {
  const fixture=await ownedLegacy('intent-null-'+field.toLowerCase(),{verification:null},hashes,{policy:'intentRequired',[field]:null})
  const before=await fullSnapshot(fixture.id)
  const status=await reconciliationStatus(pool,fixture.id)
  assert.equal(status.eligible,false)
  assert.ok(status.blockers.includes('evidence_required'))
  await assert.rejects(()=>syncCourseWaitlist(pool,fixture.id,admin.id,{slug:fixture.slug,expectedVersion:status.version},'intent-null'),e=>(e as {code:string}).code==='evidence_required')
  await assert.rejects(()=>reconcileOffering(pool,fixture.manifest))
  assert.deepEqual(await fullSnapshot(fixture.id),before)
 }
 proof.nullFields='Captured legacy null page and SQL NULL config retained; history stays unpinned and payment verification returns evidence_missing; both price paths reject conflicts, intentRequired rejects nulls, rollback and repeats verified'
 const invalidCases:[string,unknown,unknown,Record<string,unknown>?,boolean?][]=[
  ...['verification','landing','journey'].map(key=>['hash-'+key,{verification:null},{...hashes,[key]:'d'.repeat(64)}] as [string,unknown,unknown]),
  ...['','abc',-1,{},[],false].map((value,index)=>['invalid-'+index,{verification:value},hashes] as [string,unknown,unknown]),
  ...[{},null,1,[],false].map((value,index)=>['container-'+index,value,hashes] as [string,unknown,unknown]),
  ['missing-reviewed',{verification:null},hashes,{},false],
  ['invalid-price',{verification:null},hashes,{priceMinor:0}],
  ['invalid-policy',{verification:null},hashes,{policy:'invalid'}],
 ]
 for(const [label,prices,journalHashes,overrides,insert] of invalidCases) {
  const fixture=await ownedLegacy(label,prices,journalHashes,overrides,insert)
  const before=await fullSnapshot(fixture.id)
  const status=await reconciliationStatus(pool,fixture.id)
  const code=['missing-reviewed','invalid-price','invalid-policy'].includes(label)?'evidence_required':'evidence_conflict'
  assert.ok(status.blockers.includes(code),label)
  await assert.rejects(()=>syncCourseWaitlist(pool,fixture.id,admin.id,{slug:fixture.slug,expectedVersion:status.version},label),e=>(e as {code:string}).code===code)
  if(label==='missing-reviewed')await assert.rejects(()=>reconcileOffering(pool,fixture.manifest))
  assert.deepEqual(await fullSnapshot(fixture.id),before,label)
 }
 const direct=await ownedLegacy('direct',{verification:null})
 const directBefore=await fullSnapshot(direct.id)
 for(const candidate of [{...direct.manifest,priceMinor:1},{...direct.manifest,priceMinor:0},{...direct.manifest,actor:'Different reviewer'}]) {
  await assert.rejects(()=>reconcileOffering(pool,candidate))
  assert.deepEqual(await fullSnapshot(direct.id),directBefore)
 }
 await reconcileOffering(pool,direct.manifest)
 await assert.rejects(()=>reconcileOffering(pool,direct.manifest))
 proof.nullEvidence='Both policies, exact reviewed projections, all hash conflicts, malformed prices, missing/invalid review, standalone binding, rollback, repeat and immutable snapshots verified'
 const lock=await pool.connect()
 try {
  await lock.query('BEGIN');await lock.query('SELECT id FROM courses WHERE id=$1 FOR UPDATE',[other.id])
  const current=await reconciliationStatus(pool,other.id)
  const started=Date.now()
  await assert.rejects(()=>syncCourseWaitlist(pool,other.id,admin.id,{slug:other.slug,expectedVersion:current.version},'lock-timeout'),e=>(e as {code:string}).code==='55P03')
  assert.ok(Date.now()-started<6000)
 }finally{await lock.query('ROLLBACK');lock.release()}
 proof.boundedLock='Real PostgreSQL lock wait rejected within six seconds'
 assert.deepEqual(await untouched(),initialCounts)
 proof.zeroSideEffects='No enrollment, payment, coupon, mail, outbox, provider inbox or cohort changes'
 await writeFile(evidence+'/fixtures.json',JSON.stringify({admin:admin.email,learner:learner.email,disabled:disabled.email,password,courseId:course.id,slug:course.slug,blockedId:blocked.id,otherId:other.id,legacyId:legacy!.id}))
 await writeFile(evidence+'/postgres-results.json',JSON.stringify(proof,null,2))
 console.log('PASS reconciliation real PostgreSQL, concurrency, immutable evidence, rollback, lock timeout and zero side effects')
} finally {await payload.destroy()}
