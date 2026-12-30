import {PgDialect} from 'drizzle-orm/pg-core'
import {up as ensureConfirmationTemplate} from '../migrations/20261230_120000_enrollment_confirmation_email.ts'
import assert from 'node:assert/strict'
import pg from 'pg'
import type {Payload} from 'payload'
import type {EmailConfig} from '../emails/config.ts'
import {addSuppression, clearSuppression} from '../emails/suppression.ts'
import {lockSuppressionAddressSql} from '../emails/normalize-address.ts'
import {emailHealth,holdInterruptedSends,resolveEmailSend,workEmails} from '../emails/worker.ts'
import {sendTestEmail,testSendStore} from '../emails/test-send.ts'
import {enrollStudent} from '../students/postgres.ts'
import type {EmailProvider,SendResult} from '../emails/provider.ts'

/** Disposable-local DB proof shared by the historical email/suppression entrypoints.
 * All positive fixtures now use the single permitted course/template; unrelated mail is negative.
 * Never run against Staging/Prod or a connected database. Retains fixture rows for diagnosis.
 */
export function assertConfirmationProofEnvironment() {
  const url=new URL(process.env.DATABASE_URL!)
  assert.ok(['127.0.0.1','localhost'].includes(url.hostname),'disposable loopback DB only')
  const owned = process.env.PROOF_OWNER_DATABASE_URL ? new URL(process.env.PROOF_OWNER_DATABASE_URL) : null
  const migratedProof = url.pathname === '/google_learner_proof' && owned?.hostname === url.hostname && owned.port === url.port && owned.pathname === url.pathname
  assert.ok(process.env.APP_ENV === 'local' || migratedProof, 'local mode or explicitly owned migrated loopback proof only')
}
export async function enrollmentConfirmationDbProof(payload:Payload) {
  assertConfirmationProofEnvironment()
  const db=payload.db.pool,stamp=Date.now().toString(36)
  assert.equal((await db.query("SELECT id FROM courses WHERE slug='chronic-dehydration'")).rows.length,0,'use a fresh isolated fixture DB')
  const applyTemplate=()=>ensureConfirmationTemplate({db:{execute:async query=>{const statement=new PgDialect().sqlToQuery(query as Parameters<PgDialect['sqlToQuery']>[0]);return db.query(statement.sql,statement.params)}}} as Parameters<typeof ensureConfirmationTemplate>[0])
  const beforeTemplates=(await db.query('SELECT count(*)::int n FROM course_emails')).rows[0].n
  await applyTemplate()
  assert.equal((await db.query('SELECT count(*)::int n FROM course_emails')).rows[0].n,beforeTemplates,'fresh missing-course migration no-op')
  const course=await payload.create({collection:'courses',data:{title:'Confirmation proof '+stamp,slug:'chronic-dehydration',format:'video',state:'draft'}})
  const cutoff=new Date(Date.now()-1000)
  const settings:EmailConfig={enabled:true,provider:'log',allowlist:null,allowedTypes:['enrollment-confirmation'],enrollmentCutoff:cutoff,
    serverURL:'https://example.invalid',linkSecret:'synthetic-confirmation-proof-secret-32-characters'}
  await applyTemplate();await applyTemplate()
  const templates=(await db.query("SELECT id FROM course_emails WHERE course_id=$1 AND key='enrollment-confirmation'",[course.id])).rows
  assert.equal(templates.length,1,'migration replay is additive/idempotent')
  const template=templates[0]

  const createLearner=async(label:string)=>{
    const email=`confirmation-${label}-${stamp}@example.invalid`
    const id=(await enrollStudent(db,{email,name:'Synthetic',source:'manual',courseIds:[course.id]})).studentId!
    return {id,email}
  }
  const fake=(result:SendResult={ok:true,messageId:null})=>{
    const messages:Array<{email:string;key:string}>=[]
    const provider:EmailProvider={name:'fake',dryRun:false,async send(email){messages.push({email:email.to.email,key:email.idempotencyKey});assert.match(email.text,/https:\/\/example.invalid\/learn\//);return result}}
    return {provider,messages}
  }
  const scoped=(email:string)=>({...settings,allowlist:[email]})
  const row=async(id:number)=>(await db.query('SELECT * FROM email_sends WHERE course_email_id=$1 AND user_id=$2',[template.id,id])).rows[0]
  try {
    await payload.create({collection:'lessons',data:{course:course.id,title:'Fixture lesson',position:1,state:'published',youtubeUrl:'https://www.youtube.com/watch?v=dQw4w9WgXcQ'}})
    await payload.update({collection:'courses',id:course.id,data:{state:'published'}})
    for(const key of ['welcome','opening-survey','day-1','reminder-1','broadcast'])await payload.create({collection:'course-emails',data:{course:course.id,key,title:key,trigger:'enrollment',status:'approved',subject:'Blocked fixture',body:'Blocked fixture'}})
    const one=await createLearner('one'),two=await createLearner('two'),old=await createLearner('old')
    await db.query('UPDATE enrollments SET created_at=$3 WHERE user_id=$1 AND course_id=$2',[old.id,course.id,new Date(+cutoff-1)])
    const first=fake()
    await Promise.all([workEmails(db,settings,first.provider),workEmails(db,settings,first.provider),workEmails(db,settings,first.provider)])
    assert.deepEqual(first.messages.map(m=>m.email).sort(),[one.email,two.email].sort(),'concurrent claims deduplicate')
    assert.equal((await row(one.id)).status,'sent');assert.equal(await row(old.id),undefined)
    const repeat=fake();await workEmails(db,settings,repeat.provider);assert.equal(repeat.messages.length,0)
    assert.equal((await db.query('SELECT count(*)::int n FROM email_sends s JOIN course_emails t ON t.id=s.course_email_id WHERE t.course_id=$1 AND t.key<>$2',[course.id,'enrollment-confirmation'])).rows[0].n,0,'other types never claim')
    await db.query("INSERT INTO email_sends(course_email_id,user_id,course_id,status,attempts,next_attempt_at) VALUES($1,$2,$3,'failed',1,now())",[template.id,old.id,course.id])
    await workEmails(db,scoped(old.email),repeat.provider);assert.equal((await row(old.id)).status,'failed','old retry remains blocked')

    const retry=await createLearner('retry'),rejected=fake({ok:false,code:'http_429',outcome:'retry'})
    await workEmails(db,scoped(retry.email),rejected.provider)
    const retryKey=(await row(retry.id)).idempotency_key
    await workEmails(db,scoped(retry.email),rejected.provider);assert.equal(rejected.messages.length,1,'backoff')
    await db.query('UPDATE email_sends SET next_attempt_at=now() WHERE user_id=$1',[retry.id])
    const accepted=fake();await workEmails(db,scoped(retry.email),accepted.provider)
    assert.equal(accepted.messages[0].key,retryKey);assert.equal((await row(retry.id)).status,'sent')

    const unknown=await createLearner('unknown'),ambiguous=fake({ok:false,code:'timeout',outcome:'unknown'})
    await workEmails(db,scoped(unknown.email),ambiguous.provider);await workEmails(db,scoped(unknown.email),ambiguous.provider)
    assert.equal(ambiguous.messages.length,1,'unknown is not retried')
    const uncertain=await row(unknown.id)
    await resolveEmailSend(db,uncertain.id,{resolution:'resend',adminId:one.id,confirmedNotDelivered:true})
    const confirmed=fake();await workEmails(db,scoped(unknown.email),confirmed.provider)
    assert.equal(confirmed.messages[0].key,uncertain.idempotency_key)

    // An ambiguous acceptance remains uncertain through unconfirmed retry rejection/exhaustion.
    const stickyA=await createLearner('sticky-rejected'),stickyB=await createLearner('sticky-exhausted')
    const stickySettings={...settings,allowlist:[stickyA.email,stickyB.email]}
    const outcomes:Record<string,SendResult>={},stickyKeys:Record<string,string[]>={}
    const sticky:EmailProvider={name:'fake',dryRun:false,async send(email){
      (stickyKeys[email.to.email]??=[]).push(email.idempotencyKey)
      return outcomes[email.to.email]??{ok:false,code:'timeout',outcome:'unknown'}
    }}
    const healthBefore=(await emailHealth(db)).unknown
    await workEmails(db,stickySettings,sticky)
    const stickyRows=[await row(stickyA.id),await row(stickyB.id)]
    for(const entry of stickyRows){
      assert.deepEqual([entry.status,entry.delivery_uncertain],['unknown',true])
      assert.equal(await resolveEmailSend(db,entry.id,{resolution:'resend',adminId:one.id}),'resolved')
      const released=await row(entry.user_id)
      assert.equal(released.delivery_uncertain,true);assert.ok(released.dedupe_until)
    }
    outcomes[stickyA.email]={ok:false,code:'http_400',outcome:'rejected'}
    outcomes[stickyB.email]={ok:false,code:'http_429',outcome:'retry'}
    await workEmails(db,stickySettings,sticky)
    for(let attempt=2;attempt<=3;attempt++){
      await db.query('UPDATE email_sends SET next_attempt_at=now() WHERE user_id=$1',[stickyB.id])
      await workEmails(db,stickySettings,sticky)
    }
    for(const learner of [stickyA,stickyB]){
      const entry=await row(learner.id)
      assert.deepEqual([entry.status,entry.delivery_uncertain],['dead',true])
      assert.equal(new Set(stickyKeys[learner.email]).size,1,'unconfirmed retries retain the original UUID')
    }
    assert.equal((await emailHealth(db)).unknown,healthBefore+2)
    await db.query("UPDATE email_sends SET first_attempted_at=now()-interval '1 hour' WHERE id=ANY($1)",[stickyRows.map(entry=>entry.id)])
    for(const entry of stickyRows){
      assert.equal(await resolveEmailSend(db,entry.id,{resolution:'resend',adminId:one.id}),'confirmation_required')
      assert.equal((await row(entry.user_id)).status,'dead')
      assert.equal(await resolveEmailSend(db,entry.id,{resolution:'sent',adminId:one.id}),'resolved')
      assert.equal((await row(entry.user_id)).delivery_uncertain,false)
    }
    assert.equal((await emailHealth(db)).unknown,healthBefore)

    const capped=await createLearner('attempt-cap'),retrying=fake({ok:false,code:'http_429',outcome:'retry'})
    for(let i=0;i<3;i++){await db.query('UPDATE email_sends SET next_attempt_at=now() WHERE user_id=$1',[capped.id]);await workEmails(db,scoped(capped.email),retrying.provider)}
    assert.equal((await row(capped.id)).status,'dead');assert.equal(retrying.messages.length,3)

    // Mutations after discovery must still be rejected by the atomic claim.
    for(const mutation of ['cutoff','unsubscribe','pause']){
      const learner=await createLearner('claim-'+mutation),sent=fake();let changed=false
      const racing={connect:db.connect.bind(db),query:async(text:string,values?:unknown[])=>{
        const result=await db.query(text,values)
        if(!changed&&text.includes('FROM enrollments e JOIN users u')){
          changed=true
          if(mutation==='cutoff')await db.query('UPDATE enrollments SET created_at=$3 WHERE user_id=$1 AND course_id=$2',[learner.id,course.id,new Date(+cutoff-1)])
          if(mutation==='unsubscribe')await db.query('UPDATE enrollments SET emails_unsubscribed_at=now() WHERE user_id=$1 AND course_id=$2',[learner.id,course.id])
          if(mutation==='pause')await db.query("UPDATE course_emails SET status='paused' WHERE id=$1",[template.id])
        }
        return result
      }}
      await workEmails(racing as typeof db,scoped(learner.email),sent.provider)
      assert.equal(sent.messages.length,0,mutation+' at claim')
      await db.query("UPDATE course_emails SET status='approved' WHERE id=$1",[template.id])
    }

    const suppressed=await createLearner('suppressed'),blocked=fake()
    await addSuppression(db,{email:suppressed.email,reason:'manual',note:'Synthetic proof'})
    await workEmails(db,scoped(suppressed.email),blocked.provider);assert.equal(blocked.messages.length,0)
    assert.equal(await row(suppressed.id),undefined,'suppression before claim creates no send row')
    const activeSuppression=(await db.query('SELECT id FROM email_suppressions WHERE email=$1 AND cleared_at IS NULL',[suppressed.email])).rows[0]
    await clearSuppression(db,{id:activeSuppression.id,note:'Synthetic resume proof'})
    const resumed=fake();await workEmails(db,scoped(suppressed.email),resumed.provider)
    assert.deepEqual(resumed.messages.map(message=>message.email),[suppressed.email],'clear resumes eligible confirmation delivery')
    assert.equal((await row(suppressed.id)).status,'sent')
    const race=await createLearner('suppression-race'),raceSend=fake()
    await workEmails(db,scoped(race.email),raceSend.provider,new Date(),()=>new Date(),{afterClaim:async()=>{await addSuppression(db,{email:race.email,reason:'manual',note:'Synthetic claim race'})}})
    assert.equal(raceSend.messages.length,0);assert.equal((await row(race.id)).status,'skipped')
    assert.equal((await row(race.id)).last_error,'suppressed')

    // One-connection worker must release bounded lock waits without losing retry identity.
    const locked=await createLearner('one-connection'),holder=await db.connect()
    const single=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1})
    try {
      await holder.query('BEGIN');await holder.query(lockSuppressionAddressSql,[locked.email])
      const noSend=fake()
      let timeout: ReturnType<typeof setTimeout> | undefined
      try {
        await Promise.race([
          workEmails(single as typeof db,scoped(locked.email),noSend.provider,new Date(),()=>new Date(),{lockWaitCapMs:25}),
          new Promise<never>((_,reject)=>{timeout=setTimeout(()=>reject(new Error('max=1 lock wait must finish within four seconds')),4000)}),
        ])
      } finally {clearTimeout(timeout)}
      assert.equal(noSend.messages.length,0);assert.equal((await row(locked.id)).attempts,0)
      assert.equal((await row(locked.id)).status,'failed')
      assert.equal((await row(locked.id)).last_error,'address_lock_timeout')
      assert.ok((await row(locked.id)).next_attempt_at<=new Date(Date.now()+5000))
      const lockedKey=(await row(locked.id)).idempotency_key
      await holder.query('COMMIT')
      const released=fake();await workEmails(single as typeof db,scoped(locked.email),released.provider)
      assert.equal(released.messages.length,1);assert.equal(released.messages[0].key,lockedKey)
    } finally {await holder.query('ROLLBACK');holder.release();await single.end()}

    // Recovery wins ownership while a live worker is actually waiting on the address lock.
    const recovering=await createLearner('recovery-race'),recoverySend=fake(),recoveryHolder=await db.connect()
    let attempted!:()=>void
    const waiting=new Promise<void>(resolve=>{attempted=resolve})
    const observing={query:db.query.bind(db),connect:async()=>{
      const connection=await db.connect()
      return new Proxy(connection,{get(target,property){
        if(property==='query')return async(text:string,values?:unknown[])=>{
          const result=await target.query(text,values)
          if(text.includes('pg_try_advisory_xact_lock')&&result.rows[0]?.locked===false)attempted()
          return result
        }
        const value=Reflect.get(target,property)
        return typeof value==='function'?value.bind(target):value
      }})
    }}
    let run:ReturnType<typeof workEmails>|undefined
    try {
      await recoveryHolder.query('BEGIN');await recoveryHolder.query(lockSuppressionAddressSql,[recovering.email])
      run=workEmails(observing as typeof db,scoped(recovering.email),recoverySend.provider)
      await Promise.race([waiting,new Promise<never>((_,reject)=>setTimeout(()=>reject(new Error('worker never entered lock wait')),3000))])
      const claimed=await row(recovering.id),originalKey=claimed.idempotency_key
      await db.query("UPDATE email_sends SET updated_at=now()-interval '20 minutes' WHERE id=$1",[claimed.id])
      await holdInterruptedSends(db)
      await recoveryHolder.query('COMMIT')
      await run
      const recovered=await row(recovering.id)
      assert.equal(recoverySend.messages.length,0)
      assert.deepEqual([recovered.status,recovered.last_error,recovered.delivery_uncertain],['unknown','interrupted',true])
      assert.equal(recovered.idempotency_key,originalKey)
    } finally {await recoveryHolder.query('ROLLBACK');recoveryHolder.release();if(run)await run}

    const deadline=await createLearner('deadline'),deadlineSend=fake(),start=Date.now();let clock=start
    await db.query('UPDATE course_emails SET send_until=$2 WHERE id=$1',[template.id,new Date(start+60_000)])
    await workEmails(db,scoped(deadline.email),deadlineSend.provider,new Date(start),()=>new Date(clock),{afterClaim:async()=>{clock=start+120_000}})
    assert.equal(deadlineSend.messages.length,0);assert.equal((await row(deadline.id)).status,'expired')
    assert.equal((await row(deadline.id)).last_error,'window_closed')
    await db.query('UPDATE course_emails SET send_until=NULL WHERE id=$1',[template.id])

    // A deadline that closes during lock contention expires rather than becoming retryable.
    const waitingDeadline=await createLearner('waiting-deadline'),waitingSend=fake(),waitingHolder=await db.connect()
    const waitingStart=Date.now();let waitingClock=waitingStart,lockObserved=false
    const waitingPool={query:db.query.bind(db),connect:async()=>{
      const connection=await db.connect()
      return new Proxy(connection,{get(target,property){
        if(property==='query')return async(text:string,values?:unknown[])=>{
          const result=await target.query(text,values)
          if(text.includes('pg_try_advisory_xact_lock')&&result.rows[0]?.locked===false){
            lockObserved=true;waitingClock=waitingStart+120_000
          }
          return result
        }
        const value=Reflect.get(target,property)
        return typeof value==='function'?value.bind(target):value
      }})
    }}
    try {
      await db.query('UPDATE course_emails SET send_until=$2 WHERE id=$1',[template.id,new Date(waitingStart+60_000)])
      await waitingHolder.query('BEGIN');await waitingHolder.query(lockSuppressionAddressSql,[waitingDeadline.email])
      await workEmails(waitingPool as typeof db,scoped(waitingDeadline.email),waitingSend.provider,
        new Date(waitingStart),()=>new Date(waitingClock),{lockWaitCapMs:150})
      assert.equal(lockObserved,true,'deadline proof entered actual address lock contention')
      assert.equal(waitingSend.messages.length,0)
      assert.deepEqual([(await row(waitingDeadline.id)).status,(await row(waitingDeadline.id)).last_error],['expired','window_closed'])
    } finally {
      await waitingHolder.query('ROLLBACK');waitingHolder.release()
      await db.query('UPDATE course_emails SET send_until=NULL WHERE id=$1',[template.id])
    }

    const dedupe=await createLearner('dedupe-window'),dedupeSend=fake({ok:false,code:'http_429',outcome:'retry'})
    await workEmails(db,scoped(dedupe.email),dedupeSend.provider)
    await db.query("UPDATE email_sends SET next_attempt_at=now(),dedupe_until=now()+interval '1 minute' WHERE user_id=$1",[dedupe.id])
    const dedupeAfter=fake();let future=Date.now()
    await workEmails(db,scoped(dedupe.email),dedupeAfter.provider,new Date(),()=>new Date(future),{afterClaim:async()=>{future+=120_000}})
    assert.equal(dedupeAfter.messages.length,0);assert.equal((await row(dedupe.id)).status,'unknown')
    assert.equal((await row(dedupe.id)).last_error,'resend_window_passed')
    assert.equal((await row(dedupe.id)).delivery_uncertain,true)
    await db.query("UPDATE email_sends SET status='sending',updated_at=now()-interval '20 minutes' WHERE user_id=$1",[dedupe.id])
    assert.ok(await holdInterruptedSends(db));assert.equal((await row(dedupe.id)).status,'unknown')

    const before=(await db.query('SELECT count(*)::int n FROM email_test_sends')).rows[0].n
    for(const enabled of [false,true])assert.equal((await sendTestEmail({config:{enabled,extraRecipients:[one.email]},store:testSendStore(db),provider:fake().provider,input:{templateId:template.id,to:one.email,admin:{id:one.id,email:one.email}}})).status,enabled?403:404)
    assert.equal((await db.query('SELECT count(*)::int n FROM email_test_sends')).rows[0].n,before)
    console.log('PASS confirmation DB: cutoff including retries; concurrent dedupe; backoff/attempt cap; unknown/confirmed resend identity; claim races; suppression before/after claim; max=1 bounded lock/retry; deadline/dedupe expiry; interrupted holds; unrelated mail/Admin send blocked')
  } finally {
    // Retire only this proof's owned fixture, without deleting evidence or affecting existing courses.
    await db.query('UPDATE courses SET slug=$2 WHERE id=$1',[course.id,'confirmation-proof-'+stamp])
  }
}
