/** Explicit disposable-restore proof only. No external network or provider credentials. */
import assert from 'node:assert/strict'
import {networkInterfaces} from 'node:os'
import {readdir} from 'node:fs/promises'
import pg from 'pg'
import {handleMasaGate} from '../emails/readiness/endpoints.ts'
import {masaOperate,masaDryRun} from '../emails/readiness/operations.ts'
import {workEmails,holdInterruptedSends,emailHealth,resolveEmailSend} from '../emails/worker.ts'
import {emailProvider} from '../emails/provider.ts'
import {readEmailConfig} from '../emails/config.ts'
assert.equal(process.env.APP_ENV,'local')
assert.equal(process.env.BREVO_API_KEY,undefined)
assert.ok(Object.values(networkInterfaces()).flat().every(a=>!a||a.internal))
assert.equal(process.env.TASK126_SOCKET,'/srv/codex/projects/kod-t126-gate6-work/tmp/pgsocket')
const db=new pg.Pool({host:process.env.TASK126_SOCKET,database:'task126c',user:'postgres',max:4})
try {
 const {rows:[masa]}=await db.query("SELECT id,state,schedule_starts_at,survey_closing_enabled FROM courses WHERE slug='masa-banishima'")
 const {rows:[admin]}=await db.query("SELECT id FROM users WHERE role='admin' AND NOT disabled ORDER BY id LIMIT 1")
 assert.ok(masa&&admin)
 const operate=async(cohort:number,command:unknown)=>{
  const request=new Request('https://example.invalid/admin/api/masa-email-gate/'+cohort,{method:'POST',headers:{origin:'https://example.invalid','sec-fetch-site':'same-origin','content-type':'application/json'},body:JSON.stringify(command)})
  const response=await handleMasaGate({user:{id:admin.id,role:'admin',disabled:false},method:'POST',headers:request.headers,body:request.body,routeParams:{id:String(cohort)},payload:{db:{pool:db}}} as never)
  assert.equal(response.status,200,JSON.stringify(await response.clone().json()))
  return response.json()
 }
 const protectedHash=async()=>(await db.query(`SELECT (SELECT md5(jsonb_agg(c ORDER BY id)::text) FROM courses c WHERE id<>$1) courses,(SELECT md5(to_jsonb(u)::text) FROM users u WHERE id=4) user4,(SELECT md5(jsonb_agg(t ORDER BY id)::text) FROM course_emails t WHERE course_id<>$1) templates`,[masa.id])).rows[0]
 const before=await protectedHash()
 await db.query("SELECT set_config('waitlist.command','authorized',false)")
 const start=new Date('2027-01-17T08:00:00Z')
 await db.query("UPDATE courses SET state='published',schedule_starts_at=$2 WHERE id=$1",[masa.id,start])
 const cohort=async(key:string)=>(await db.query("INSERT INTO course_cohorts(course_id,key,label,starts_at) VALUES($1,$2,'Synthetic email proof',$3) RETURNING id",[masa.id,key,start])).rows[0].id
 const h=await cohort('synthetic-gate6')
 const user=async(key:string)=>(await db.query("INSERT INTO users(email,name,role,test_user) VALUES($1,'Synthetic Learner','learner',true) RETURNING id",[key+'@example.invalid'])).rows[0].id
 const enroll=async(u:number)=>(await db.query('INSERT INTO enrollments(course_id,user_id) VALUES($1,$2) RETURNING id',[masa.id,u])).rows[0].id
 const old=await user('gate6-old'),fresh=await user('gate6-fresh')
 const oldE=await enroll(old)
 assert.equal((await db.query('SELECT cohort_id FROM email_cohort_enrollments WHERE enrollment_id=$1',[oldE])).rows[0].cohort_id,h)
 const source={action:'draft',key:'welcome',subject:'Synthetic {{firstName}}',body:'Synthetic course test copy only.',trigger:'enrollment',offsetHours:0,windowHours:168}
 await operate(h,source)
 await db.query("UPDATE course_emails SET status='approved' WHERE key=$1",[`cohort-${h}-welcome`])
 const config=readEmailConfig(process.env),provider=emailProvider(config)
 const baseline=(await readdir(config.captureDir!)).filter(f=>f.endsWith('.json')).length
 const captures=async()=>(await readdir(config.captureDir!)).filter(f=>f.endsWith('.json')).length-baseline
 await workEmails(db,config,provider);assert.equal(await captures(),0)
 await operate(h,{action:'approve'})
 const cutoff=(await db.query('SELECT masa_email_cutoff($1) t',[h])).rows[0].t
 const e=await enroll(fresh)
 assert.equal((await db.query('SELECT cohort_id FROM email_cohort_enrollments WHERE enrollment_id=$1',[e])).rows[0].cohort_id,h)
 const dryResponse=await handleMasaGate({user:{id:admin.id,role:'admin'},method:'GET',headers:new Headers({'sec-fetch-site':'same-origin'}),routeParams:{id:String(h)},payload:{db:{pool:db}}} as never)
 assert.equal(dryResponse.status,200)
 const dry=await dryResponse.json();assert.equal(dry.counts[0].due,1);assert.equal(dry.counts[0].blocked,1)
 await workEmails(db,{...config,masaEnabled:false},provider);assert.equal(await captures(),0)
 const summary=await workEmails(db,config,provider);console.log('worker',JSON.stringify(summary))
 assert.equal(await captures(),1)
 await workEmails(db,config,provider);assert.equal(await captures(),1)
 assert.equal((await db.query('SELECT count(*)::int n FROM email_cohort_sends')).rows[0].n,1)
 console.log('PASS automatic enrollment binding, preapproval/default-off deny, dry run due/blocked, real capture worker, once-only delivery')
 // Revoke between claim and provider, then restore approval. Fixed cutoff never moves.
 const race=await user('gate6-race');await enroll(race)
 await workEmails(db,config,provider,new Date(),()=>new Date(),{afterClaim:async()=>{await operate(h,{action:'revoke'})}})
 assert.equal(await captures(),1)
 await operate(h,{action:'approve'})
 assert.equal(+(await db.query('SELECT masa_email_cutoff($1) t',[h])).rows[0].t,+cutoff)
 await workEmails(db,config,provider);assert.equal(await captures(),2)
 console.log('PASS final-boundary revocation, gated retry, fixed cutoff across reapproval')
 const dateRace=await user('gate6-date-race');await enroll(dateRace)
 await workEmails(db,config,provider,new Date(),()=>new Date(),{afterClaim:async()=>{await db.query('UPDATE courses SET schedule_starts_at=$2 WHERE id=$1',[masa.id,new Date('2027-01-18T08:00:00Z')])}})
 assert.equal(await captures(),2)
 await db.query('UPDATE courses SET schedule_starts_at=$2 WHERE id=$1',[masa.id,start])
 await workEmails(db,config,provider);assert.equal(await captures(),2)
 console.log('PASS date change after claim, sticky invalidation on date restore')
 await operate(h,{action:'approve'})
 // Legacy templates and work must remain byte-identical across worker runs.
 const {rows:[legacyT]}=await db.query("INSERT INTO course_emails(course_id,key,title,status,trigger,subject,body,send_at,send_until) VALUES($1,'december-synthetic','Synthetic','approved','scheduled','Synthetic','Synthetic','2026-12-01','2026-12-02') RETURNING id",[masa.id])
 for(const status of ['failed','unknown','sending']) {
  const u=await user('gate6-legacy-'+status);await enroll(u)
  await db.query("INSERT INTO email_sends(course_email_id,user_id,course_id,status,attempts,next_attempt_at,updated_at,created_at) VALUES($1,$2,$3,$4,1,'2026-12-01','2026-12-01','2026-12-01')",[legacyT.id,u,masa.id,status])
 }
 const legacyHash=async()=>(await db.query('SELECT md5(jsonb_agg(s ORDER BY id)::text) hash FROM email_sends s WHERE course_email_id=$1',[legacyT.id])).rows[0].hash
 const legacyBefore=await legacyHash()
 await workEmails(db,config,provider);await workEmails(db,config,provider)
 assert.equal(await legacyHash(),legacyBefore)
 assert.ok(!(await db.query('SELECT user_id FROM email_sends WHERE user_id=$1',[old])).rows.length)
 console.log('PASS December/legacy failed unknown sending byte-identical, no pre-cutoff catch-up')

 // Required recording/survey gates operate on the logical key, not its qualified physical key.
 for(const key of ['day-1','closing-survey']) {
  await masaOperate(db,h,admin.id,{...source,key})
  await db.query("UPDATE course_emails SET status='approved' WHERE key=$1",[`cohort-${h}-${key}`])
 }
 await db.query('UPDATE courses SET survey_closing_enabled=false WHERE id=$1',[masa.id])
 const gated=await user('gate6-content-gated');await enroll(gated)
 const preContent=await captures()
 await workEmails(db,config,provider)
 assert.equal(await captures(),preContent+1,'welcome only; daily and closing survey remain held')
 await masaOperate(db,h,admin.id,{...source,key:'expired'})
 await db.query("UPDATE course_emails SET status='approved',send_until=now()-interval '1 second' WHERE key=$1",[`cohort-${h}-expired`])
 const expiredDry=await masaDryRun(db,h)
 assert.ok(expiredDry.counts.find(x=>x.type==='expired')!.expired>0)
 assert.equal(expiredDry.counts.find(x=>x.type==='expired')!.due,0)
 console.log('PASS logical daily/recording and closing-survey gates; expired dry-run counts')
 // A newly bound interrupted send is visible, safely held, and audited reconciliation works.
 await masaOperate(db,h,admin.id,{...source,key:'interrupted'})
 const {rows:[interruptTemplate]}=await db.query('SELECT id FROM course_emails WHERE key=$1',[`cohort-${h}-interrupted`])
 const {rows:[interrupted]}=await db.query("INSERT INTO email_sends(course_email_id,user_id,course_id,status,attempts,first_attempted_at,updated_at) VALUES($1,$2,$3,'sending',1,now()-interval '1 hour',now()-interval '20 minutes') RETURNING id",[interruptTemplate.id,fresh,masa.id])
 assert.ok((await emailHealth(db)).stuck>=1)
 await holdInterruptedSends(db)
 assert.equal((await db.query('SELECT status FROM email_sends WHERE id=$1',[interrupted.id])).rows[0].status,'unknown')
 assert.equal(await legacyHash(),legacyBefore)
 assert.equal(await resolveEmailSend(db,interrupted.id,{resolution:'resend',adminId:admin.id}),'confirmation_required')
 assert.equal(await resolveEmailSend(db,interrupted.id,{resolution:'resend',adminId:admin.id,confirmedNotDelivered:true}),'resolved')
 const resolved=(await db.query('SELECT resolved_by_id,resolved_at FROM email_sends WHERE id=$1',[interrupted.id])).rows[0]
 assert.equal(resolved.resolved_by_id,admin.id);assert.ok(resolved.resolved_at)
 console.log('PASS new bound interrupted sends remain visible, become unknown, require safe audited reconciliation; legacy unchanged')
 const h2=await cohort('synthetic-gate6-second')
 const ambiguous=await user('gate6-ambiguous')
 const unbound=await enroll(ambiguous)
 assert.equal((await db.query('SELECT count(*)::int n FROM email_cohort_enrollments WHERE enrollment_id=$1',[unbound])).rows[0].n,0,'ambiguous cohort blocks email, not enrollment')
 await db.query("SELECT set_config('waitlist.command','authorized',false)")
 await db.query('UPDATE course_cohorts SET starts_at=$2 WHERE id=$1',[h2,new Date('2027-02-01T08:00:00Z')])
 await assert.rejects(()=>masaOperate(db,h2,admin.id,{...source,key:'second'}),/Matching new cohort dates/)
 await db.query('UPDATE courses SET schedule_starts_at=$2 WHERE id=$1',[masa.id,new Date('2027-02-01T08:00:00Z')])
 await masaOperate(db,h2,admin.id,{...source,key:'second'})
 await db.query("UPDATE course_emails SET status='approved' WHERE key=$1",[`cohort-${h2}-second`])
 await masaOperate(db,h2,admin.id,{action:'approve'})
 const second=await user('gate6-second');await enroll(second)
 const beforeSecond=await captures()
 await workEmails(db,config,provider)
 assert.equal(await captures(),beforeSecond+1)
 assert.equal((await db.query('SELECT count(*)::int n FROM email_sends s JOIN email_cohort_templates t ON t.template_id=s.course_email_id WHERE t.cohort_id=$1 AND s.user_id<>$2',[h2,second])).rows[0].n,0)
 console.log('PASS second cohort auto-binding/delivery and isolation from first cohort members')
 assert.equal((await db.query('SELECT cohort_id FROM email_cohort_enrollments WHERE enrollment_id=$1',[e])).rows[0].cohort_id,h)
 // First approval blocked on a lock must not admit enrollments begun during the wait.
 const raceDate=new Date('2030-01-17T08:00:00Z')
 await db.query('UPDATE courses SET schedule_starts_at=$2 WHERE id=$1',[masa.id,raceDate])
 const {rows:[raceCohort]}=await db.query("INSERT INTO course_cohorts(course_id,key,label,starts_at) VALUES($1,'synthetic-cutoff-race','Synthetic cutoff race',$2) RETURNING id",[masa.id,raceDate])
 const during=await user('gate6-cutoff-wait')
 const blocker=await db.connect()
 await blocker.query('BEGIN');await blocker.query('SELECT pg_advisory_xact_lock(2026123015,$1)',[masa.id])
 const approval=masaOperate(db,raceCohort.id,admin.id,{action:'approve'})
 async function waitForLocks(count:number){
  const end=Date.now()+3000
  while(Date.now()<end){
   if((await db.query('SELECT count(*)::int n FROM pg_locks WHERE locktype=\'advisory\' AND classid=2026123015 AND NOT granted')).rows[0].n>=count)return
   await new Promise(resolve=>setTimeout(resolve,10))
  }
  assert.fail('Expected blocked course lock waiters')
 }
 await waitForLocks(1)
 const enrollment= enroll(during)
 await waitForLocks(2)
 await blocker.query('COMMIT');blocker.release()
 await Promise.all([approval,enrollment])
 assert.equal((await db.query('SELECT e.created_at<masa_email_cutoff($1) excluded FROM enrollments e WHERE e.user_id=$2 AND e.course_id=$3',[raceCohort.id,during,masa.id])).rows[0].excluded,true)
 const instant=(await db.query('SELECT r.approved_at=masa_email_cutoff(r.cohort_id) same FROM cohort_email_readiness r WHERE r.cohort_id=$1',[raceCohort.id])).rows[0]
 assert.equal(instant.same,true)
 console.log('PASS concurrent first approval/enrollment lock wait: preapproval enrollment excluded; one exact cutoff/approval instant')
 await db.query('UPDATE courses SET state=$2,schedule_starts_at=$3,survey_closing_enabled=$4 WHERE id=$1',[masa.id,masa.state,masa.schedule_starts_at,masa.survey_closing_enabled])
 const noDate=await user('gate6-no-date')
 await db.query('UPDATE courses SET schedule_starts_at=NULL WHERE id=$1',[masa.id])
 const noDateEnrollment=await enroll(noDate)
 assert.equal((await db.query('SELECT count(*)::int n FROM email_cohort_enrollments WHERE enrollment_id=$1',[noDateEnrollment])).rows[0].n,0)
 await db.query('UPDATE courses SET schedule_starts_at=$2 WHERE id=$1',[masa.id,masa.schedule_starts_at])
 console.log('PASS missing/ambiguous cohort preserves ordinary enrollment without granting mail eligibility')
 assert.deepEqual(await protectedHash(),before)
 console.log('PASS existing restored CMS courses/protected user/#101 unchanged; second cohort',h2)
 const {rows:[chronic]}=await db.query("SELECT id,state FROM courses WHERE slug='chronic-dehydration'")
 assert.equal(chronic.state,'published')
 const confirmation=await user('gate6-confirmation')
 const confirmConfig={...config,masaEnabled:false,allowedTypes:['enrollment-confirmation'] as const,enrollmentCutoff:new Date(),allowlist:['gate6-confirmation@example.invalid']}
 await db.query('INSERT INTO enrollments(course_id,user_id) VALUES($1,$2)',[chronic.id,confirmation])
 const beforeConfirmation=await captures()
 await workEmails(db,{...confirmConfig,allowedTypes:[...confirmConfig.allowedTypes]},emailProvider({...confirmConfig,allowedTypes:[...confirmConfig.allowedTypes]}))
 assert.equal(await captures(),beforeConfirmation+1)
 assert.deepEqual(await protectedHash(),before)
 console.log('PASS #101 existing approved template real capture with Masa switch off')
} finally {await db.end()}
