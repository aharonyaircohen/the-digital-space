import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {readEmailPolicy,isEmailDeliveryAllowed,enrollmentConfirmationBody,enrollmentConfirmationSubject,enrollmentConfirmationSenderName} from '../emails/policy.ts'
import {renderEnrollmentConfirmation} from '../emails/enrollment-confirmation.ts'
import {brevoProvider,emailProvider} from '../emails/provider.ts'
import {runTestSendCli,parseTestSendArgs} from '../emails/test-send-cli.ts'
import {testSendProvider} from '../emails/test-send.ts'
import {workEmails} from '../emails/worker.ts'
import {activationReady} from '../waitlist/policy.ts'
import {handleSubmit} from '../waitlist/service.ts'
import {dispatchBatch} from '../conversion/dispatch.ts'

const cutoff='2026-12-30T00:00:00.000Z'
const policyEnv={EMAIL_ALLOWED_TYPES:'enrollment-confirmation',EMAIL_ENROLLMENT_CUTOFF:cutoff}
const policy=readEmailPolicy(policyEnv)
const metadata={type:'enrollment-confirmation',courseSlug:'chronic-dehydration',templateKey:'enrollment-confirmation',render:{firstName:'Synthetic',courseId:4},enrollmentCreatedAt:new Date(cutoff)}
const config={...policy,enabled:true,provider:'brevo',allowlist:null,apiKey:'synthetic',from:{email:'sender@example.invalid',name:'Other'},serverURL:'https://example.invalid',linkSecret:'synthetic-confirmation-link-secret-32-characters'}
const message={...renderEnrollmentConfirmation({firstName:'Synthetic',origin:'https://example.invalid',courseId:4}),to:{email:'recipient@example.invalid',name:'Synthetic'},unsubscribeUrl:'https://example.invalid/unsubscribe',tags:['enrollment-confirmation'],idempotencyKey:'00000000-0000-4000-8000-000000000101',templateKey:'enrollment-confirmation',emailPolicy:metadata}
const testEnv={...policyEnv,EMAIL_SENDING_ENABLED:'false',EMAIL_TEST_SEND_ENABLED:'true',EMAIL_TEST_RECIPIENTS:'recipient@example.invalid',SERVER_URL:'https://example.invalid',EMAIL_PROVIDER:'brevo',BREVO_API_KEY:'synthetic'}

test('type and cutoff fail closed; cutoff is a real UTC instant, inclusive at the boundary',()=>{
 for(const c of [readEmailPolicy({}),{...policy,allowedTypes:[]},{...policy,enrollmentCutoff:null},{...policy,enrollmentCutoff:new Date('invalid')}])assert.equal(isEmailDeliveryAllowed(c,metadata),false)
 for(const value of ['welcome','*','enrollment-confirmation,welcome',',enrollment-confirmation'])assert.throws(()=>readEmailPolicy({...policyEnv,EMAIL_ALLOWED_TYPES:value}))
 for(const value of ['today','2026-12-30','2026-12-30T00:00:00','2026-02-30T00:00:00Z','2026-12-30T24:00:00Z'])assert.throws(()=>readEmailPolicy({...policyEnv,EMAIL_ENROLLMENT_CUTOFF:value}))
 for(const [delta,allowed] of [[-1,false],[0,true],[1,true]])assert.equal(isEmailDeliveryAllowed(policy,{...metadata,enrollmentCreatedAt:new Date(Date.parse(cutoff)+delta)}),allowed)
 for(const patch of [{type:'welcome'},{courseSlug:'masa-banishima'},{templateKey:'welcome'},{enrollmentCreatedAt:undefined}])assert.equal(isEmailDeliveryAllowed(policy,{...metadata,...patch}),false)
 assert.equal(isEmailDeliveryAllowed(policy,undefined),false)
})

test('approved copy, sender and fallback match the independent approval verbatim with no additions',()=>{
 const approved=readFileSync(new URL('../emails/templates/enrollment-confirmation.approved.md',import.meta.url),'utf8')
 const body=approved.split('---BODY---\n')[1].split('\n---END---')[0]
 assert.equal(enrollmentConfirmationBody,body)
 assert.equal(enrollmentConfirmationSubject,approved.match(/^Subject: (.*)$/m)[1])
 assert.equal(enrollmentConfirmationSenderName,approved.match(/^Sender name: (.*)$/m)[1])
 for(const name of ['Synthetic',null,undefined,'','   ','fallback@example.invalid']){
  const rendered=renderEnrollmentConfirmation({firstName:name,origin:'https://example.invalid',courseId:4})
  const first=name==='Synthetic'?'היי Synthetic,':'היי,'
  assert.equal(rendered.text,body.replace('היי {{firstName}},',first).replace('{{portalLink}}','https://example.invalid/learn/4'))
  assert.equal(rendered.subject,enrollmentConfirmationSubject)
  assert.match(rendered.html,/<html lang="he" dir="rtl">/)
  assert.match(rendered.html,/dir="ltr"/)
  assert.match(rendered.html,/overflow-wrap:anywhere/)
  assert.doesNotMatch(rendered.text+rendered.html,/[«»—]|\{\{|קיבלת את המייל|להפסקת המיילים/)
 }
 assert.doesNotMatch(renderEnrollmentConfirmation({firstName:'<script>alert(1)</script>',origin:'https://example.invalid',courseId:4}).html,/<script>/)
})

test('both provider factories and direct Brevo reject every nonapproved type/course/template/cutoff before fetch',async()=>{
 let calls=0
 const request=async()=>{calls++;return new Response('{}',{status:201})}
 for(const factory of [brevoProvider,emailProvider]){
  for(const field of ['subject','html','text'])assert.equal((await factory(config,request).send({...message,[field]:'Altered'})).ok,false)
  for(const patch of [{type:'survey'},{type:'recording'},{type:'reminder'},{type:'broadcast'},{type:'waitlist'},{type:'waitlist-conversion'},{courseSlug:'other'},{templateKey:'welcome'},{enrollmentCreatedAt:new Date(0)}]){
   assert.equal((await factory(config,request).send({...message,emailPolicy:{...metadata,...patch}})).ok,false)
  }
  for(const c of [{...config,allowedTypes:[]},{...config,enrollmentCutoff:null},{...config,enabled:false},{...config,serverURL:'https://example.invalid/path'},{...config,serverURL:'https://user:pass@example.invalid'}])assert.equal((await factory(c,request).send(message)).ok,false)
  assert.equal((await factory(config,request).send({...message,emailPolicy:undefined})).ok,false)
  assert.equal((await factory(config,request).send({...message,emailPolicy:{...metadata,test:true}})).ok,false)
 }
 assert.equal(calls,0)
 let sent
 const live=brevoProvider(config,async(_url,init)=>{sent=JSON.parse(init.body);return new Response('{}',{status:201})})
 assert.equal((await live.send(message)).ok,true)
 assert.equal(sent.to.length,1)
 assert.equal(sent.sender.name,enrollmentConfirmationSenderName)
 assert.equal(sent.subject,enrollmentConfirmationSubject)
})

test('synthetic test provider requires cutoff, general disabled and the one exact recipient',async()=>{
 let calls=0
 const request=async()=>{calls++;return new Response('{}',{status:201})}
 const email={...message,emailPolicy:{...metadata,test:true,enrollmentCreatedAt:undefined}}
 assert.equal((await testSendProvider(testEnv,request).send(email)).ok,true)
 for(const env of [{...testEnv,EMAIL_ENROLLMENT_CUTOFF:undefined},{...testEnv,EMAIL_ALLOWED_TYPES:undefined}])assert.equal((await testSendProvider(env,request).send(email)).ok,false)
 assert.equal((await testSendProvider(testEnv,request).send({...email,to:{email:'other@example.invalid',name:''}})).ok,false)
 for(const patch of [{EMAIL_SENDING_ENABLED:'true'},{EMAIL_TEST_SEND_ENABLED:'false'},{EMAIL_TEST_RECIPIENTS:'a@example.invalid,b@example.invalid'},{EMAIL_TEST_RECIPIENTS:''}])assert.throws(()=>testSendProvider({...testEnv,...patch},request))
 for(const field of ['subject','html','text'])assert.equal((await testSendProvider(testEnv,request).send({...email,[field]:'Altered'})).ok,false)
 assert.equal(calls,1)
})

test('CLI makes exactly one attempt without enrollment access, retries, or a subject prefix',async()=>{
 let sent=0,resolved=0
 const result=await runTestSendCli({argv:['--to','recipient@example.invalid'],env:testEnv,
  resolveCourse:async()=>{resolved++;return 4},provider:{dryRun:false,send:async email=>{sent++;assert.equal(email.subject,enrollmentConfirmationSubject);assert.equal(email.text.split('\n')[0],'היי,');return {ok:true,messageId:null}}}})
 assert.equal(result.exitCode,0);assert.equal(sent,1);assert.equal(resolved,1)
 const ambiguous=await runTestSendCli({argv:['--to','recipient@example.invalid'],env:testEnv,resolveCourse:async()=>4,
  provider:{send:async()=>{sent++;return {ok:false,code:'timeout',outcome:'unknown'}}}})
 assert.equal(ambiguous.exitCode,1);assert.equal(sent,2,'no automatic retry')
 for(const argv of [['--to','a@example.invalid','--to','b@example.invalid'],['--course-id','4','--course-id','5'],['--to','a@example.invalid,b@example.invalid']]){
  const rejected=await runTestSendCli({argv,env:testEnv,resolveCourse:()=>assert.fail('rejection must precede DB access'),provider:{send:()=>assert.fail('must not send')}})
  assert.equal(rejected.exitCode,1)
 }
 assert.throws(()=>parseTestSendArgs(['--origin','https://example.invalid','--origin','https://other.invalid']))
 for(const patch of [{EMAIL_SENDING_ENABLED:'true'},{EMAIL_ENROLLMENT_CUTOFF:undefined},{EMAIL_TEST_RECIPIENTS:'a@example.invalid,b@example.invalid'},{EMAIL_TEST_SEND_ENABLED:'false'}]){
  assert.equal((await runTestSendCli({argv:['--to','recipient@example.invalid'],env:{...testEnv,...patch},resolveCourse:()=>assert.fail('must fail before DB')})).exitCode,1)
 }
})

const intake={...policyEnv,APP_ENV:'production',RENDER:'true',WAITLIST_TRUST_RENDER_PROXY:'true',WAITLIST_ENABLED:'true',WAITLIST_CONVERSION_ENABLED:'false',WAITLIST_ORIGIN:'https://gameofcreation.tech',SERVER_URL:'https://gameofcreation.tech',WAITLIST_RATE_SECRET:'synthetic-intake-rate-secret-32-characters',WAITLIST_EXCLUDED_EMAILS:'excluded@example.invalid'}
async function withEnv(env,work){const before={...process.env};try{Object.assign(process.env,env);return await work()}finally{for(const key of Object.keys(env)){if(before[key]===undefined)delete process.env[key];else process.env[key]=before[key]}}}

test('Masa intake stays open with narrow general sending and during the test; conversion still closes it',async()=>{
 for(const switches of [{EMAIL_SENDING_ENABLED:'false',EMAIL_TEST_SEND_ENABLED:'false'},{EMAIL_SENDING_ENABLED:'true',EMAIL_TEST_SEND_ENABLED:'false'},{EMAIL_SENDING_ENABLED:'false',EMAIL_TEST_SEND_ENABLED:'true'}]){
  const env={...intake,...switches}
  assert.equal(activationReady(env),true)
  assert.equal(activationReady({...env,WAITLIST_CONVERSION_ENABLED:'true'}),false)
  await withEnv(env,async()=>{
   const queries=[]
   const db={release(){},async query(sql){queries.push(sql)
    if(sql.includes('INSERT INTO waitlist_rate_buckets'))return {rows:[{count:1}]}
    if(sql.includes('FROM courses'))return {rows:[{id:7,title:'Synthetic',slug:'masa-banishima',landing_enabled:true,landing_published:true,mode:'waitlist'}]}
    if(sql.includes('FROM course_registration_policies'))return {rows:[{mode:'waitlist'}]}
    if(sql.includes('FROM course_waitlist_configurations'))return {rows:[{wording_version:'v1'}]}
    if(sql.includes('INSERT INTO course_waitlist_entries'))return {rows:[{id:101}]}
    return {rows:[]}
   }}
   const pool={query:db.query,connect:async()=>db}
   const previous=globalThis.fetch;globalThis.fetch=()=>assert.fail('intake must not send email')
   try{
    const response=await handleSubmit(new Request('https://gameofcreation.tech/courses/masa-banishima/waitlist',{method:'POST',headers:{origin:intake.WAITLIST_ORIGIN,'sec-fetch-site':'same-origin','x-forwarded-for':'192.0.2.1',accept:'application/json','content-type':'application/json'},body:JSON.stringify({fullName:'Synthetic',email:'new@example.invalid'})}),pool,'masa-banishima')
    assert.equal(response.status,200)
    assert.ok(queries.some(sql=>sql.includes('INSERT INTO course_waitlist_entries')))
    assert.equal(queries.some(sql=>/email_sends|domain_events|INSERT INTO enrollments|conversion_recipients/.test(sql)),false)
    const result=await dispatchBatch({query:()=>assert.fail('conversion must not query')},7,1,1,{noNetwork:true,send:()=>assert.fail('conversion must not send')})
    assert.deepEqual(result,{disabled:true,sent:0})
   }finally{globalThis.fetch=previous}
  })
 }
 assert.equal(activationReady({...intake,EMAIL_SENDING_ENABLED:'true',EMAIL_ALLOWED_TYPES:'welcome'}),false)
 assert.equal(activationReady({...intake,EMAIL_SENDING_ENABLED:'true',EMAIL_ENROLLMENT_CUTOFF:undefined}),false)
})

test('worker filters unrelated templates, old enrollments and rechecks cutoff/course/key on both claim paths',async()=>{
 for(const retry of [false,true]){
  const seen=[];let delivered=0
  const template={id:1,course_id:4,key:'enrollment-confirmation',course_slug:'chronic-dehydration',trigger:'enrollment',send_at:null,send_until:null,not_before:null,requires_lesson_id:null}
  const candidates=[{user_id:1,created_at:new Date(Date.parse(cutoff)-1),send_id:null},{user_id:2,created_at:new Date(cutoff),send_id:retry?10:null}]
  const claim={course_id:retry?5:4,id:10,attempts:1,idempotency_key:'synthetic',email:'recipient@example.invalid',name:'Synthetic',allowed:true,deadline:null,course_slug:'chronic-dehydration',template_key:'enrollment-confirmation',enrollment_created_at:new Date(cutoff)}
  const db={release(){},async query(sql,params){seen.push({sql,params})
   if(sql.includes('pg_try_advisory_xact_lock'))return {rows:[{locked:true}]}
   if(sql.includes('SELECT dedupe_until FROM email_sends'))return {rows:[{dedupe_until:null}]}
   if(sql.trim().startsWith('SELECT 1 FROM email_suppressions'))return {rows:[]}
   if(sql.startsWith('SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM payment_simulation_checkouts'))return {rows:[{}]}
   if(sql.includes('WITH k AS')){assert.match(sql,/c.slug=\$5/);assert.match(sql,/t.key=\$6 AND \(c.slug='masa-banishima' OR t.trigger='enrollment'\)/);assert.match(sql,/e.created_at >= \$4::timestamptz/);assert.equal(params[4],'chronic-dehydration');assert.equal(params[5],'enrollment-confirmation');if(retry){assert.match(sql,/s.id=\$7/);assert.equal(params[6],10)}return {rows:[claim]}}
   if(sql.includes('FROM course_emails t JOIN courses c'))return {rows:[{...template,key:'welcome'},{...template,course_slug:'other'},{...template,trigger:'scheduled'},template]}
   if(sql.includes('FROM enrollments e JOIN users u'))return {rows:candidates}
   return {rows:[],rowCount:0}
  }}
  const pool={query:db.query,connect:async()=>db}
  const provider={dryRun:false,send:async email=>{delivered++;assert.deepEqual(email.emailPolicy,{...metadata,render:{firstName:claim.name,courseId:claim.course_id},enrollmentCreatedAt:claim.enrollment_created_at});assert.ok(email.text.includes('/learn/'+claim.course_id));assert.equal(email.tags[0],'course-'+claim.course_id);return {ok:true,messageId:null}}}
  await workEmails(pool,config,provider,new Date(cutoff))
  assert.equal(delivered,1)
  assert.equal(seen.filter(x=>x.sql.includes('WITH k AS')).length,1)
  assert.equal(seen.filter(x=>x.sql.includes('FROM enrollments e JOIN users u')).length,1)
 }
 for(const c of [{...config,enrollmentCutoff:null},{...config,allowedTypes:[]}])assert.equal((await workEmails({query:()=>assert.fail('disabled worker must not query')},c,{dryRun:false})).disabled,true)
})

test('additive migration is scoped, parameterized, registered and cannot overwrite existing templates',async()=>{
 const {up,down}=await import('../migrations/20261230_120000_enrollment_confirmation_email.ts')
 const {PgDialect}=await import('drizzle-orm/pg-core')
 const calls=[]
 await up({db:{execute:async query=>calls.push(new PgDialect().sqlToQuery(query))}})
 assert.equal(calls.length,1)
 assert.match(calls[0].sql,/INSERT INTO course_emails/)
 assert.match(calls[0].sql,/FROM courses c\s+WHERE c.slug = \$\d+/)
 assert.match(calls[0].sql,/ON CONFLICT \(course_id, key\) DO NOTHING/)
 assert.doesNotMatch(calls[0].sql,/UPDATE|DELETE|TRUNCATE/)
 assert.ok(calls[0].params.includes('chronic-dehydration'))
 assert.ok(calls[0].params.includes('Enrollment confirmation'))
 assert.ok(calls[0].params.includes(enrollmentConfirmationBody))
 await down({db:{execute:()=>assert.fail('down must not delete')}})
 assert.match(readFileSync(new URL('../migrations/index.ts',import.meta.url),'utf8'),/20261230_120000_enrollment_confirmation_email/)
})

test('documented npm CLI command exists and targets the singleton implementation',()=>{
 const pkg=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8'))
 assert.equal(pkg.scripts['email:test-enrollment'],'node --env-file-if-exists=.env emails/test-send-cli.ts')
 const docs=readFileSync(new URL('../docs/enrollment-confirmation.md',import.meta.url),'utf8')
 assert.ok(docs.includes('npm run email:test-enrollment -- --to'))
})
