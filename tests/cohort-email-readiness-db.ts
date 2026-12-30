/** Local-only proof on the newest staging restore. Never creates a course or contacts a provider. */
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {networkInterfaces} from 'node:os'
import {readdir,readFile} from 'node:fs/promises'
import pg from 'pg'
import {readinessSchemaSQL} from '../emails/readiness/schema.ts'
import {conversionCohortReady} from '../emails/readiness/store.ts'
import {noSimulationEnrollmentSql,noSimulationRecipientSql} from '../emails/simulation-exclusion.ts'
import {readEmailConfig} from '../emails/config.ts'
import {emailProvider} from '../emails/provider.ts'
import {workEmails} from '../emails/worker.ts'
import {enrollmentConfirmationBody,enrollmentConfirmationSubject} from '../emails/policy.ts'
import {ensureSimulationConsent,simulationConsentRevision} from '../simulation/prerequisites.ts'
import {masaCycle2Emails} from '../emails/masa-cycle2.ts'

assert.equal(process.env.APP_ENV,'local')
assert.equal(process.env.EMAIL_TRANSPORT,'capture')
assert.equal(process.env.EMAIL_PROVIDER,'log')
assert.equal(process.env.BREVO_API_KEY,undefined)
assert.equal(process.env.PAYMENT_SIMULATION_ENABLED,'false','durable exclusion must survive disabled simulation')
assert.ok(Object.values(networkInterfaces()).flat().every(address=>!address||address.internal),'network namespace must have no external interface')
const socket=process.env.TASK126_SOCKET!,capture=process.env.EMAIL_CAPTURE_DIR!
assert.match(socket,/^\/srv\/codex\/projects\/kod-t126-gate3-work\/tmp\/pgsocket$/)
assert.match(capture,/^\/srv\/codex\/projects\/kod-t126-gate3-work\/tmp\/capture$/)
const connection={host:socket,database:'task126',user:'postgres'}
const db=new pg.Pool({...connection,max:1})
const stamp=randomUUID().replaceAll('-',''),start=new Date('2027-01-17T17:00:00Z'),changed=new Date(+start+3600_000)
let originalStart:Date|null=null,masaId:number|undefined
try {
 assert.equal((await db.query('SELECT current_database() name')).rows[0].name,'task126')
 const {rows:[masa]}=await db.query("SELECT id,schedule_starts_at FROM courses WHERE slug='masa-banishima'")
 const {rows:[chronic]}=await db.query("SELECT id FROM courses WHERE slug='chronic-dehydration'")
 assert.ok(masa&&chronic,'existing courses required; demo courses forbidden')
 masaId=masa.id;originalStart=masa.schedule_starts_at
 const baseline=(await db.query('SELECT (SELECT count(*) FROM cohort_email_readiness)::int approvals,(SELECT count(*) FROM course_emails)::int templates,(SELECT count(*) FROM email_sends)::int sends')).rows[0]
 assert.equal(baseline.approvals,0,'migration approves nothing')
 await db.query(readinessSchemaSQL);await db.query(readinessSchemaSQL)
 assert.deepEqual((await db.query('SELECT (SELECT count(*) FROM cohort_email_readiness)::int approvals,(SELECT count(*) FROM course_emails)::int templates,(SELECT count(*) FROM email_sends)::int sends')).rows[0],baseline,'replay creates no approvals/templates/sends')
 const protectedHash=async()=>(await db.query(`SELECT md5((SELECT jsonb_agg(c ORDER BY id)::text FROM courses c WHERE id IN (1,2,3,$1))) courses,
 (SELECT md5(to_jsonb(u)::text) FROM users u WHERE id=4) protected_user,
 (SELECT md5(jsonb_agg(t ORDER BY id)::text) FROM course_emails t WHERE course_id=$1) confirmation`,[chronic.id])).rows[0]
 const beforeProtected=await protectedHash()
 const createUser=async(label:string,role='learner')=>(await db.query('INSERT INTO users(email,name,role,test_user) VALUES($1,$2,$3,true) RETURNING id,email',[`t126-${stamp}-${label}@example.invalid`,'Synthetic proof',role])).rows[0]
 const admin=await createUser('admin','admin'),learner=await createUser('learner'),old=await createUser('old'),sim=await createUser('simulation')
 assert.notEqual(admin.id,4);assert.notEqual(learner.id,4)
 await db.query("SELECT set_config('waitlist.command','authorized',false),set_config('simulation.command','authorized',false)")
 const {rows:[cohort]}=await db.query("INSERT INTO course_cohorts(course_id,key,label,starts_at) VALUES($1,$2,'Synthetic readiness proof',$3) RETURNING id",[masa.id,'proof-'+stamp,start])
 assert.equal(await conversionCohortReady(db,masa.id,cohort.id),false,'missing course date and approval')
 await db.query('UPDATE courses SET schedule_starts_at=$2 WHERE id=$1',[masa.id,start])
 assert.equal(await conversionCohortReady(db,masa.id,cohort.id),false,'dates alone never approve')
 const approve=async(actor=admin.id,date=start)=>(await db.query('INSERT INTO cohort_email_readiness(cohort_id,course_id,approved_by_id,approved_at,approved_starts_at) VALUES($1,$2,$3,clock_timestamp(),$4) RETURNING id',[cohort.id,masa.id,actor,date])).rows[0].id
 await assert.rejects(()=>approve(learner.id),/active admin/)
 await assert.rejects(()=>approve(admin.id,changed),/matching dates/)
 let approval=await approve()
 assert.equal(await conversionCohortReady(db,masa.id,cohort.id),true,'pre-opening approval works')
 assert.equal(await conversionCohortReady(db,masa.id,null),false,'offering must bind a cohort')
 await db.query("SELECT set_config('waitlist.command','authorized',false)")
 await db.query('UPDATE course_cohorts SET starts_at=$2 WHERE id=$1',[cohort.id,changed])
 assert.equal(await conversionCohortReady(db,masa.id,cohort.id),false,'cohort date change')
 await db.query("SELECT set_config('waitlist.command','authorized',false)")
 await db.query('UPDATE course_cohorts SET starts_at=$2 WHERE id=$1',[cohort.id,start])
 assert.equal(await conversionCohortReady(db,masa.id,cohort.id),false,'restoring date cannot revive approval')
 approval=await approve()
 await db.query('UPDATE courses SET schedule_starts_at=NULL WHERE id=$1',[masa.id])
 assert.equal(await conversionCohortReady(db,masa.id,cohort.id),false,'date removal')
 await db.query('UPDATE courses SET schedule_starts_at=$2 WHERE id=$1',[masa.id,start])
 assert.equal(await conversionCohortReady(db,masa.id,cohort.id),false,'course date restoration still requires approval')
 approval=await approve()
 await db.query('UPDATE cohort_email_readiness SET invalidated_at=clock_timestamp() WHERE id=$1',[approval])
 assert.equal(await conversionCohortReady(db,masa.id,cohort.id),false,'revoked')
 await assert.rejects(()=>db.query('UPDATE cohort_email_readiness SET invalidated_at=NULL WHERE id=$1',[approval]),/Immutable/)
 await assert.rejects(()=>db.query('DELETE FROM cohort_email_readiness WHERE id=$1',[approval]),/retained/)
 approval=await approve()
 // Restricted runtime gets SELECT only; final advisory locks require no UPDATE grants.
 await db.query("DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='task126_readiness_reader') THEN CREATE ROLE task126_readiness_reader NOLOGIN; END IF; END $$")
 await db.query('GRANT SELECT ON courses,course_cohorts,users TO task126_readiness_reader')
 await db.query(readinessSchemaSQL)
 const reader=new pg.Client(connection);await reader.connect()
 try{
  await reader.query('SET ROLE task126_readiness_reader');await reader.query('BEGIN')
  assert.equal(await conversionCohortReady(reader as unknown as typeof db,masa.id,cohort.id,true),true)
  await reader.query('COMMIT')
  await assert.rejects(()=>reader.query('UPDATE cohort_email_readiness SET invalidated_at=now() WHERE id=$1',[approval]),/permission denied/)
 }finally{await reader.end()}
 // The final lock serializes date changes/revocation with the provider boundary.
 const writer=new pg.Client(connection);await writer.connect()
 const held=await db.connect()
 try{
  await held.query('BEGIN');assert.equal(await conversionCohortReady(held as unknown as typeof db,masa.id,cohort.id,true),true)
  await writer.query("SET lock_timeout='150ms'")
  await assert.rejects(()=>writer.query('UPDATE courses SET schedule_starts_at=$2 WHERE id=$1',[masa.id,changed]),/lock timeout/)
  await assert.rejects(()=>writer.query('UPDATE cohort_email_readiness SET invalidated_at=now() WHERE id=$1',[approval]),/lock timeout/)
  await held.query('COMMIT')
  await writer.query('UPDATE courses SET schedule_starts_at=$2 WHERE id=$1',[masa.id,changed])
 }finally{await held.query('ROLLBACK');held.release();await writer.end()}
 assert.equal(await conversionCohortReady(db,masa.id,cohort.id),false,'committed change before final check denies')
 await db.query('UPDATE courses SET schedule_starts_at=$2 WHERE id=$1',[masa.id,start])
 console.log('PASS additive replay; zero approvals; exact dates/admin/cohort; missing/conflicting/removed dates; sticky invalidation; revocation; restricted reader; final-boundary races')

 const cutoff=new Date(Date.now()-1000)
 for(const user of [learner,old])await db.query('INSERT INTO enrollments(user_id,course_id) VALUES($1,$2)',[user.id,chronic.id])
 await db.query('UPDATE enrollments SET created_at=$3 WHERE user_id=$1 AND course_id=$2',[old.id,chronic.id,new Date(+cutoff-1)])
 await db.query('INSERT INTO enrollments(user_id,course_id) VALUES($1,$2)',[sim.id,masa.id])
 const legacy=masaCycle2Emails[0]
 const {rows:[legacyTemplate]}=await db.query(`INSERT INTO course_emails(course_id,key,title,status,trigger,subject,body,send_until)
 VALUES($1,$2,$3,'approved','enrollment',$4,$5,$6) RETURNING id`,[masa.id,legacy.key,legacy.title,legacy.subject,legacy.body,legacy.sendUntil])
 await db.query("INSERT INTO email_sends(course_email_id,user_id,course_id,status,attempts,next_attempt_at) VALUES($1,$2,$3,'failed',1,now())",[legacyTemplate.id,sim.id,masa.id])
 const oldSends=(await db.query('SELECT * FROM email_sends WHERE course_id=$1',[masa.id])).rows
 const config=readEmailConfig({...process.env,EMAIL_SENDING_ENABLED:'true',EMAIL_ALLOWED_TYPES:'enrollment-confirmation',EMAIL_ENROLLMENT_CUTOFF:cutoff.toISOString(),EMAIL_ALLOWLIST:[learner.email,old.email,sim.email].join(',')})
 const provider=emailProvider(config)
 assert.equal(provider.name,'capture')
 await workEmails(db as unknown as Parameters<typeof workEmails>[0],config,provider)
 await workEmails(db as unknown as Parameters<typeof workEmails>[0],config,provider)
 assert.equal((await db.query("SELECT count(*)::int n FROM email_sends WHERE course_id=$1 AND user_id=$2 AND status='sent'",[chronic.id,learner.id])).rows[0].n,1)
 assert.equal((await db.query('SELECT count(*)::int n FROM email_sends WHERE course_id=$1 AND user_id=$2',[chronic.id,old.id])).rows[0].n,0,'old confirmation cannot catch up')
 assert.deepEqual((await db.query('SELECT * FROM email_sends WHERE course_id=$1',[masa.id])).rows,oldSends,'legacy Masa retry remains untouched')
 const files=await readdir(capture);assert.equal(files.filter(file=>file.endsWith('.json')).length,1,'double run captures once')
 const message=JSON.parse(await readFile(capture+'/'+files.find(file=>file.endsWith('.json')),'utf8'))
 assert.equal(message.to.email,learner.email);assert.equal(message.subject,enrollmentConfirmationSubject)
 assert.equal(message.text,enrollmentConfirmationBody.replace('היי {{firstName}},','היי Synthetic,').replace('{{portalLink}}','https://example.invalid/learn/'+chronic.id))
 // A simulator attempt remains excluded after the capability is disabled, without
 // relying on mutable testUser or enrollment unsubscribe flags.
 const {rows:[consent]}=await db.query(`INSERT INTO course_consents(first_name,last_name,email,slug,wording_version,wording)
 VALUES('Synthetic','Proof',$1,'masa-banishima','proof','Synthetic fixture') RETURNING id`,[sim.email])
 await ensureSimulationConsent(db as unknown as Parameters<typeof ensureSimulationConsent>[0])
 const policy={key:simulationConsentRevision}
 const {rows:[intent]}=await db.query(`INSERT INTO checkout_intents(course_id,commercial_revision,price_minor,currency,expected_page_id,consent_id,consent_revision,consent_snapshot,login_email,expires_at)
 VALUES($1,1,36000,'ILS','simulation:proof',$2,$3,'{}',$4,now()+interval '1 hour') RETURNING id`,[masa.id,consent.id,policy.key,sim.email])
 await db.query("SELECT set_config('simulation.command','authorized',false)")
 await db.query("INSERT INTO payment_simulation_checkouts(id,learner_id,journey,invitation_status,expires_at) VALUES($1,$2,'normal','none',now()+interval '1 hour')",[intent.id,sim.id])
 assert.equal((await db.query(`SELECT ${noSimulationEnrollmentSql('$1','$2')} safe`,[masa.id,sim.id])).rows[0].safe,false)
 assert.equal((await db.query(`SELECT ${noSimulationRecipientSql('$1','$2','NULL')} safe`,[masa.id,sim.email])).rows[0].safe,false)
 const changedEmail=`t126-${stamp}-changed@example.invalid`
 await db.query('UPDATE users SET email=$2 WHERE id=$1',[sim.id,changedEmail])
 assert.equal((await db.query(`SELECT ${noSimulationRecipientSql('$1','$2','NULL')} safe`,[masa.id,sim.email])).rows[0].safe,false,'retained checkout email survives identity changes')
 assert.equal((await db.query(`SELECT ${noSimulationRecipientSql('$1','$2','NULL')} safe`,[masa.id,changedEmail])).rows[0].safe,false,'current identity is also excluded')
 await db.query("SELECT set_config('waitlist.command','authorized',false),set_config('simulation.command','authorized',false)")
 const {rows:[entry]}=await db.query(`INSERT INTO course_waitlist_entries(course_id,full_name,email_normalized,status,first_source,requested_at,status_changed_at,request_wording_version)
 VALUES($1,'Synthetic proof',$2,'waiting','direct',now(),now(),'synthetic-proof') RETURNING id`,[masa.id,sim.email])
 const {rows:[conversionIntent]}=await db.query(`INSERT INTO checkout_intents(course_id,commercial_revision,price_minor,currency,expected_page_id,consent_id,consent_revision,consent_snapshot,login_email,expires_at)
 VALUES($1,1,36000,'ILS','simulation:proof',$2,$3,'{}',$4,now()+interval '1 hour') RETURNING id`,[masa.id,consent.id,policy.key,sim.email])
 await db.query("INSERT INTO payment_simulation_checkouts(id,learner_id,journey,entry_id,invitation_status,expires_at) VALUES($1,$2,'conversion',$3,'redeeming',now()+interval '1 hour')",[conversionIntent.id,sim.id,entry.id])
 assert.equal((await db.query(`SELECT ${noSimulationRecipientSql('$1','$2','$3')} safe`,[masa.id,'different@example.invalid',entry.id])).rows[0].safe,false,'explicit retained entry association excludes independently of email')

 assert.equal((await db.query(`SELECT ${noSimulationEnrollmentSql('$1','$2')} safe`,[chronic.id,learner.id])).rows[0].safe,true)
 assert.deepEqual(await protectedHash(),beforeProtected,'protected courses/users and #101 template unchanged')
 console.log('PASS capture-only #101 approved copy/cutoff/idempotency; old December template/retry blocked; durable simulator exclusion with flag off and changed identity/retained entry; protected existing CMS data unchanged')
} finally {
 if(masaId)await db.query('UPDATE courses SET schedule_starts_at=$2 WHERE id=$1',[masaId,originalStart])
 await db.end()
}
