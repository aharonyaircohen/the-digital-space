import assert from 'node:assert/strict'
import {mkdir,writeFile} from 'node:fs/promises'
import {getPayload} from 'payload'
import config from '../payload.config'
import {saveConfiguration,setMode,createCohort,submit,setStatus,entries,summary,exportCsv,command} from '../waitlist/postgres.ts'
import {submissionSchema,filterSchema} from '../waitlist/schema.ts'
import {handleSubmit} from '../waitlist/service.ts'
import {admit,admitContact} from '../waitlist/rate.ts'
import {resolveBuildSha} from '../ops/build-sha.ts'
import {waitlistCopy} from '../waitlist/copy.ts'

assert.equal(process.env.APP_ENV,'local')
const proofDatabase=new URL(process.env.DATABASE_URL!);assert.equal(proofDatabase.hostname,'127.0.0.1');assert.equal(proofDatabase.port,process.env.WAITLIST_PROOF_PG_PORT||'55439');assert.equal(proofDatabase.pathname,'/waitlist')
const evidence=process.env.WAITLIST_PROOF_EVIDENCE||'../evidence'
await mkdir(evidence,{recursive:true})
const payload=await getPayload({config}),pool=payload.db.pool
const proof:Record<string,unknown>={commit:resolveBuildSha()}
try {
 await pool.query("SELECT setval(pg_get_serial_sequence('courses','id'),greatest((SELECT coalesce(max(id),0) FROM courses),31000)); SELECT setval(pg_get_serial_sequence('users','id'),greatest((SELECT coalesce(max(id),0) FROM users),31000))")
 const suffix=Date.now().toString(36)
 const admin=await payload.create({collection:'users',data:{email:`admin-${suffix}@example.invalid`,password:'Synthetic-demo-only-567890!',role:'admin',disabled:false,testUser:true,name:'Synthetic Admin'}})
 const learner=await payload.create({collection:'users',data:{email:`learner-${suffix}@example.invalid`,password:'Synthetic-demo-only-567890!',role:'learner',disabled:false,testUser:true,name:'Synthetic Learner'}})
 const disabled=await payload.create({collection:'users',data:{email:`disabled-${suffix}@example.invalid`,password:'Synthetic-demo-only-567890!',role:'admin',disabled:true,testUser:true,name:'Disabled Admin'}})
 const makeCourse=async(label:string)=>payload.create({collection:'courses',data:{title:label,slug:'issue31-'+label.toLowerCase().replace(/[^a-z0-9]/g,'-')+'-'+suffix,format:'document',state:'draft',landing:{enabled:true,published:true,lead:'Synthetic course',heroTitle:label}}})
 const c=await makeCourse('Breathing'),other=await makeCourse('Water')
 const configInput={headline:waitlistCopy.headline,shortDescription:'תהליך חי של 7 ערבים בזום, עם עבודת נשימה פעילה, מעמיקה ואינטנסיבית.',estimatedPriceLabel:'מחיר משוער: 520 ש"ח',confirmationMessage:waitlistCopy.confirmation,cohortLabel:'המחזור הבא',wordingVersion:'issue31-v1',expectedRevision:0}
 await assert.rejects(()=>setMode(pool,c.id,admin.id,{mode:'waitlist',expectedRevision:0}),(e: unknown)=>(e as {code?:string;status?:number}).code==='configuration_required')
 await saveConfiguration(pool,c.id,admin.id,configInput)
 await saveConfiguration(pool,other.id,admin.id,{...configInput,headline:waitlistCopy.cta,shortDescription:'מיני-קורס מוקלט - שלב 3 - סינון מי שתייה.',estimatedPriceLabel:'מחיר משוער: 147-247 ש"ח',cohortLabel:null})
 await setMode(pool,c.id,admin.id,{mode:'waitlist',expectedRevision:0})
 await setMode(pool,other.id,admin.id,{mode:'waitlist',expectedRevision:0})
 const cohort=await createCohort(pool,c.id,admin.id,{key:'next',label:'המחזור הבא'})
 const foreignCohort=await createCohort(pool,other.id,admin.id,{key:'foreign',label:'Synthetic foreign'})
 const zeroTables=['email_sends','domain_events','enrollments','webhook_inbox','users']
 const snapshot=async()=>Object.fromEntries(await Promise.all(zeroTables.map(async table=>[table,Number((await pool.query(`SELECT count(*) n FROM ${table}`)).rows[0].n)])))
 const baseCounts=await snapshot()
 const input=(email?:string,phone?:string)=>submissionSchema.parse({fullName:'שם סינתטי',...(email?{email}:{}),...(phone?{phone}:{}),source:'direct'})
 const count=async()=>Number((await pool.query('SELECT count(*) n FROM course_waitlist_entries WHERE course_id=$1',[c.id])).rows[0].n)
 for(const [label,email,phone] of [['email','parallel@example.invalid',undefined],['phone',undefined,'+12025550123'],['both','both@example.invalid','+12025550124']] as const){
  const before=await count()
  await Promise.all(Array.from({length:20},()=>submit(pool,c.slug!,input(email,phone))))
  assert.equal(await count(),before+1,label+' dedup')
 }
 proof.concurrency='20 each email-only, phone-only, both: one record each'
 await submit(pool,other.slug!,input('parallel@example.invalid'))
 const rowA=(await pool.query('SELECT * FROM course_waitlist_entries WHERE course_id=$1 AND email_normalized=$2',[c.id,'parallel@example.invalid'])).rows[0]
 const rowB=(await pool.query('SELECT * FROM course_waitlist_entries WHERE course_id=$1 AND phone_normalized=$2',[c.id,'+12025550123'])).rows[0]
 const beforeCollision=JSON.stringify((await pool.query('SELECT * FROM course_waitlist_entries WHERE id=ANY($1::int[]) ORDER BY id',[[rowA.id,rowB.id]])).rows)
 await submit(pool,c.slug!,input('parallel@example.invalid','+12025550123'))
 assert.equal(JSON.stringify((await pool.query('SELECT * FROM course_waitlist_entries WHERE id=ANY($1::int[]) ORDER BY id',[[rowA.id,rowB.id]])).rows),beforeCollision)
 await assert.rejects(()=>submit(pool,c.slug!,{...input('mismatch@example.invalid'),cohortKey:'foreign'}),(e: unknown)=>(e as {code?:string;status?:number}).code==='invalid_cohort')
 await assert.rejects(()=>command(pool,db=>db.query("INSERT INTO course_waitlist_entries(course_id,cohort_id,full_name,email_normalized,status,first_source,requested_at,status_changed_at,request_wording_version) VALUES($1,$2,'x','bad-cohort@example.invalid','waiting','direct',now(),now(),'v1')",[c.id,foreignCohort.id])),(e: unknown)=>(e as {code?:string;status?:number}).code==='23503')
 await assert.rejects(()=>pool.query('UPDATE course_waitlist_entries SET full_name=$2 WHERE id=$1',[rowA.id,'changed']))
 await assert.rejects(()=>command(pool,db=>db.query('UPDATE course_waitlist_entries SET full_name=$2 WHERE id=$1',[rowA.id,'changed'])))
 await assert.rejects(()=>command(pool,db=>db.query("INSERT INTO course_waitlist_entries(course_id,full_name,email_normalized,status,first_source,requested_at,status_changed_at,request_wording_version) VALUES($1,'x','parallel@example.invalid','waiting','direct',now(),now(),'v1')",[c.id])),(e: unknown)=>(e as {code?:string;status?:number}).code==='23505')
 await assert.rejects(()=>command(pool,db=>db.query("INSERT INTO course_waitlist_entries(course_id,full_name,status,first_source,requested_at,status_changed_at,request_wording_version) VALUES($1,'x','waiting','direct',now(),now(),'v1')",[c.id])),(e: unknown)=>(e as {code?:string;status?:number}).code==='23514')
 proof.identity='Cross-course allowed; collision immutable; cross-course cohort FK/unique/contact constraints enforced'
 // Read native APIs with access enabled; hooks reject even Local API overrideAccess writes.
 for(const user of [undefined,learner,disabled]){
  await assert.rejects(()=>payload.find({collection:'course-waitlist-entries',overrideAccess:false,user}),(e: unknown)=>(e as {code?:string;status?:number}).status===403)
 }
 for(const user of [undefined,learner,disabled])for(const overrideAccess of [undefined,true,false])await assert.rejects(()=>payload.findDistinct({collection:'course-waitlist-entries',field:'emailNormalized',user,...(overrideAccess===undefined?{}:{overrideAccess})}),(e:unknown)=>(e as {status?:number}).status===403)
 await assert.rejects(()=>payload.update({collection:'course-waitlist-entries',id:rowA.id,overrideAccess:true,data:{status:'notified'}}))
 await assert.rejects(()=>payload.find({collection:'course-waitlist-entries'}),(e:unknown)=>(e as {status?:number}).status===403)
 const native=await payload.find({collection:'course-waitlist-entries',overrideAccess:false,user:admin,where:{course:{in:[c.id,other.id]}}})
 assert.equal(native.totalDocs,4)
 await assert.rejects(()=>setStatus(pool,rowA.id,admin.id,{status:'notified',reason:'approved_notification',expectedRevision:2}),(e: unknown)=>(e as {code?:string;status?:number}).code==='stale_revision')
 const notified=await setStatus(pool,rowA.id,admin.id,{status:'notified',reason:'approved_notification',expectedRevision:1})
 await setStatus(pool,rowA.id,admin.id,{status:'notified',reason:'approved_notification',expectedRevision:notified.revision})
 await submit(pool,c.slug!,input('parallel@example.invalid'))
 assert.equal(Number((await pool.query('SELECT revision FROM course_waitlist_entries WHERE id=$1',[rowA.id])).rows[0].revision),2)
 await setStatus(pool,rowB.id,admin.id,{status:'unsubscribed',reason:'verified_unsubscribe',expectedRevision:1})
 await submit(pool,c.slug!,input(undefined,'+12025550123'))
 assert.equal((await pool.query('SELECT status FROM course_waitlist_entries WHERE id=$1',[rowB.id])).rows[0].status,'unsubscribed')
 // Verified status history: wrong enrollment rejects atomically; terminal conversion.
 const {rows:[wrongEnrollment]}=await pool.query('INSERT INTO enrollments(course_id,user_id,created_at,updated_at) VALUES($1,$2,now(),now()) RETURNING id',[other.id,learner.id])
 const {rows:[rightEnrollment]}=await pool.query('INSERT INTO enrollments(course_id,user_id,created_at,updated_at) VALUES($1,$2,now(),now()) RETURNING id',[c.id,learner.id])
 const eventsBefore=Number((await pool.query('SELECT count(*) n FROM course_waitlist_status_events WHERE entry_id=$1',[rowA.id])).rows[0].n)
 await assert.rejects(()=>setStatus(pool,rowA.id,admin.id,{status:'converted',reason:'verified_enrollment',expectedRevision:2,enrollmentId:wrongEnrollment.id}),(e:unknown)=>(e as {code?:string}).code==='verified_enrollment_required')
 assert.equal(Number((await pool.query('SELECT count(*) n FROM course_waitlist_status_events WHERE entry_id=$1',[rowA.id])).rows[0].n),eventsBefore)
 await setStatus(pool,rowA.id,admin.id,{status:'converted',reason:'verified_enrollment',expectedRevision:2,enrollmentId:rightEnrollment.id})
 const convertedBefore=JSON.stringify((await pool.query('SELECT * FROM course_waitlist_entries WHERE id=$1',[rowA.id])).rows[0])
 await submit(pool,c.slug!,input('parallel@example.invalid'))
 assert.equal(JSON.stringify((await pool.query('SELECT * FROM course_waitlist_entries WHERE id=$1',[rowA.id])).rows[0]),convertedBefore)
 await assert.rejects(()=>setStatus(pool,rowA.id,admin.id,{status:'waiting',reason:'verified_renewal',expectedRevision:3}),(e:unknown)=>(e as {code?:string}).code==='invalid_transition')
 await setStatus(pool,rowA.id,admin.id,{status:'unsubscribed',reason:'verified_unsubscribe',expectedRevision:3})
 await assert.rejects(()=>setStatus(pool,rowA.id,admin.id,{status:'waiting',reason:'verified_renewal',expectedRevision:4}),(e:unknown)=>(e as {code?:string}).code==='converted_terminal')
 const firstUnsubscribe=(await pool.query('SELECT unsubscribed_at FROM course_waitlist_entries WHERE id=$1',[rowB.id])).rows[0].unsubscribed_at
 await setStatus(pool,rowB.id,admin.id,{status:'waiting',reason:'verified_renewal',expectedRevision:2})
 await setStatus(pool,rowB.id,admin.id,{status:'unsubscribed',reason:'verified_unsubscribe',expectedRevision:3})
 assert.deepEqual((await pool.query('SELECT unsubscribed_at FROM course_waitlist_entries WHERE id=$1',[rowB.id])).rows[0].unsubscribed_at,firstUnsubscribe)
 const countBeforeRollback=await count()
 await assert.rejects(()=>command(pool,async db=>{
  const {rows:[entry]}=await db.query("INSERT INTO course_waitlist_entries(course_id,full_name,email_normalized,status,first_source,requested_at,status_changed_at,request_wording_version) VALUES($1,'Rollback','rollback@example.invalid','waiting','direct',now(),now(),'v1') RETURNING id",[c.id])
  await db.query("INSERT INTO course_waitlist_status_events(entry_id,to_status,reason,service_actor,occurred_at) VALUES($1,'waiting','course_request','public_submit',now())",[entry.id])
  throw Error('synthetic rollback')
 }))
 assert.equal(await count(),countBeforeRollback)
 assert.equal((await pool.query("SELECT id FROM course_waitlist_entries WHERE email_normalized='rollback@example.invalid'")).rowCount,0)
 proof.transitions='Verified same-course conversion, wrong enrollment rejected without event, conversion terminal, historical timestamps retained, duplicate immutable, entry/event rollback atomic'
 // Reporting source fixture in a separate course, exact 2/1/1/1 plus test exclusions.
 const report=await makeCourse('Reporting')
 await saveConfiguration(pool,report.id,admin.id,configInput);await setMode(pool,report.id,admin.id,{mode:'waitlist',expectedRevision:0})
 let excludedPhone=0
 await command(pool,async db=>{
  for(const [i,status] of ['waiting','waiting','notified','converted','unsubscribed','waiting','notified','converted','unsubscribed','waiting','waiting'].entries()){
   const excluded=i>=5&&i<=8
   const email=excluded?`excluded-${i}@example.invalid`:i>=9?null:`report-${i}@example.invalid`
   const {rows:[r]}=await db.query(`INSERT INTO course_waitlist_entries(course_id,full_name,email_normalized,phone_normalized,status,first_source,requested_at,status_changed_at,request_wording_version)
     VALUES($1,'Synthetic reporting',$2,$3,$4,'direct',now(),now(),'v1') RETURNING id`,[report.id,email,i===9?'+12025550999':i===10?'+12025550998':null,status])
   if(i===9)excludedPhone=r.id
  }
 })
 process.env.WAITLIST_EXCLUDED_EMAILS='excluded@example.invalid,'+[5,6,7,8].map(i=>`excluded-${i}@example.invalid`).join(',')
 process.env.WAITLIST_EXCLUDED_ENTRY_IDS=String(excludedPhone)
 process.env.WAITLIST_EXCLUDED_PHONES='+12025550998'
 const f=filterSchema.parse({course:report.id})
 assert.deepEqual(await summary(pool,f),{waiting:2,notified:1,converted:1,unsubscribed:1,interested:3,total:5})
 assert.equal((await entries(pool,f)).rows.length,5)
 const csv=await exportCsv(pool,f,admin.id);assert.equal(csv.split('\r\n').length-2,3)
 assert.equal((await exportCsv(pool,filterSchema.parse({course:report.id,status:'all'}),admin.id)).split('\r\n').length-2,5)
 const allCsvs=await Promise.all(['waiting','notified','converted','unsubscribed'].map(status=>exportCsv(pool,filterSchema.parse({course:report.id,status}),admin.id)))
 assert.equal(allCsvs.reduce((n,s)=>n+s.split('\r\n').length-2,0),5)
 const nativeReport=await payload.find({collection:'course-waitlist-entries',overrideAccess:false,user:admin,where:{course:{equals:report.id}}})
 assert.equal(nativeReport.totalDocs,5)
 const distinctEmails=await payload.findDistinct({collection:'course-waitlist-entries',field:'emailNormalized',user:admin,overrideAccess:true,where:{course:{equals:report.id}}})
 assert.equal(distinctEmails.values.length,5);assert.ok(distinctEmails.values.every(v=>!String(v.emailNormalized).includes('excluded')))
 const distinctPhones=await payload.findDistinct({collection:'course-waitlist-entries',field:'phoneNormalized',user:admin,where:{course:{equals:report.id}}});assert.ok(distinctPhones.values.every(v=>!['+12025550999','+12025550998'].includes(String(v.phoneNormalized))))
 proof.reporting={interested:3,total:5,groups:[2,1,1,1],defaultCsv:3,allStatusCsv:5,nativeTotal:5}
 const excludedBackup=process.env.WAITLIST_EXCLUDED_EMAILS;delete process.env.WAITLIST_EXCLUDED_EMAILS
 await assert.rejects(()=>exportCsv(pool,f,admin.id),(e: unknown)=>(e as {code?:string;status?:number}).status===503)
 await assert.rejects(()=>payload.find({collection:'course-waitlist-entries',overrideAccess:false,user:admin}),(e: unknown)=>(e as {code?:string;status?:number}).status===403)
 await assert.rejects(()=>payload.findDistinct({collection:'course-waitlist-entries',field:'emailNormalized',user:admin,overrideAccess:true}),(e:unknown)=>(e as {status?:number}).status===403)
 process.env.WAITLIST_EXCLUDED_EMAILS=excludedBackup
 // Closure holds the same course lock as submissions. Once committed, no new lead.
 const closing=await pool.connect();await closing.query('BEGIN');await closing.query('SELECT id FROM courses WHERE id=$1 FOR UPDATE',[c.id])
 const pending=submit(pool,c.slug!,input('race@example.invalid')).then(()=>null,error=>error as {code?:string})
 await closing.query("SELECT set_config('waitlist.command','authorized',true)");await closing.query("UPDATE course_registration_policies SET mode='closed',revision=revision+1 WHERE course_id=$1",[c.id]);await closing.query("UPDATE courses SET commerce_registration_mode='closed' WHERE id=$1",[c.id]);await closing.query('COMMIT');closing.release()
 assert.equal((await pending)?.code,'mode_changed')
 assert.equal((await pool.query('SELECT id FROM course_waitlist_entries WHERE email_normalized=$1',['race@example.invalid'])).rowCount,0)
 await setMode(pool,c.id,admin.id,{mode:'waitlist',expectedRevision:2})
 await setMode(pool,c.id,admin.id,{mode:'closed',cohortId:cohort.id,expectedRevision:1})
 await assert.rejects(()=>submit(pool,c.slug!,{...input('cohort-closed@example.invalid'),cohortKey:'next'}),(e: unknown)=>(e as {code?:string;status?:number}).code==='mode_changed')
 await setMode(pool,c.id,admin.id,{mode:'waitlist',cohortId:cohort.id,expectedRevision:2})
 await assert.rejects(()=>setMode(pool,c.id,admin.id,{mode:'open',expectedRevision:3}),(e: unknown)=>(e as {code?:string;status?:number}).code==='checkout_not_ready')
 proof.races='Course closure serialized against pending submission; cohort closed rejects; stale revision/readiness guard enforced'
 // HTTP boundary: invalid, unknown, repeated, oversize, honeypot, rate and outage.
 await pool.query("UPDATE waitlist_rate_buckets SET count=0 WHERE id LIKE 'ip:%'")
 const request=(body:string,extra:Record<string,string>={})=>new Request((process.env.WAITLIST_ORIGIN||'http://127.0.0.1:8866')+'/courses/'+c.slug+'/waitlist/submit',{method:'POST',headers:{origin:process.env.WAITLIST_ORIGIN||'http://127.0.0.1:8866','sec-fetch-site':'same-origin','content-type':'application/x-www-form-urlencoded',accept:'application/json',...extra},body})
 const noOrigin=await handleSubmit(request('fullName=x&email=x@example.invalid',{origin:'null'}),pool,c.slug!);assert.equal(noOrigin.status,403)
 const invalid=await handleSubmit(request('fullName=x&email=bad'),pool,c.slug!);assert.equal(invalid.status,422)
 const repeat=await handleSubmit(request('fullName=x&fullName=y&email=x@example.invalid'),pool,c.slug!);assert.equal(repeat.status,422)
 const unknown=await handleSubmit(request('fullName=x&email=x@example.invalid&status=converted'),pool,c.slug!);assert.equal(unknown.status,422)
 const beforeHoney=await count();const honey=await handleSubmit(request('fullName=x&email=honey@example.invalid&honeypot=filled'),pool,c.slug!);assert.equal(honey.status,200);assert.deepEqual(await honey.json(),{ok:true});assert.equal(await count(),beforeHoney)
 const large=await handleSubmit(request('x'.repeat(8193)),pool,c.slug!);assert.equal(large.status,413)
 const limited=await handleSubmit(request('fullName=x&email=rate@example.invalid'),pool,c.slug!);assert.equal(limited.status,429)
 const admissions=await Promise.all(Array.from({length:20},()=>admit(pool,'two-instance-concurrency-'+suffix,5,'proof')))
 assert.equal(admissions.filter(Boolean).length,5)
 await assert.rejects(()=>admit({connect:async()=>{throw Error('offline')}} as unknown as typeof pool,'x',5),(e: unknown)=>(e as {code?:string;status?:number}).status===503)
 const oldGlobal=process.env.WAITLIST_GLOBAL_LIMIT;process.env.WAITLIST_GLOBAL_LIMIT='2'
 try{for(const key of ['capacity-first','capacity-second']){assert.equal(await admit(pool,key,5,'capacity-'+suffix),true);assert.equal(await admitContact(pool,[key+'@example.invalid','+12025550'+(key.endsWith('first')?'881':'882')]),true)}assert.equal(await admit(pool,'capacity-third',5,'capacity-'+suffix),false)}finally{if(oldGlobal===undefined)delete process.env.WAITLIST_GLOBAL_LIMIT;else process.env.WAITLIST_GLOBAL_LIMIT=oldGlobal}
 proof.http='Origin 403; invalid/repeated/mass assignment 422; body 413; honey 200/no insert; rate 429; concurrent shared rate admits 5/20; outage 503'
 // Zero-send and related mutations: submits never create these records.
 const finalCounts=await snapshot()
 assert.deepEqual(finalCounts,{...baseCounts,enrollments:baseCounts.enrollments+2})
 proof.zeroSend={before:baseCounts,after:finalCounts,explicitOwnedEnrollmentFixtures:2}
 await writeFile((process.env.WAITLIST_PROOF_EVIDENCE||'../evidence')+'/fixtures.json',JSON.stringify({courseId:c.id,slug:c.slug,waterId:other.id,waterSlug:other.slug,adminEmail:admin.email,learnerEmail:learner.email,disabledEmail:disabled.email,password:'Synthetic-demo-only-567890!',excludedPhone,excludedPhones:process.env.WAITLIST_EXCLUDED_PHONES,excludedEmails:process.env.WAITLIST_EXCLUDED_EMAILS},null,2))
 await writeFile((process.env.WAITLIST_PROOF_EVIDENCE||'../evidence')+'/postgres-proof.json',JSON.stringify(proof,null,2))
 console.log('PASS waitlist real Postgres concurrency, identity, constraints, access, reporting, closure races, HTTP limits, zero-send')
} finally {await payload.destroy()}
