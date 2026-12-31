/** Local disposable restore only. All Make calls are injected mocks, egress guard required. */
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {writeFile} from 'node:fs/promises'
import pg from 'pg'
import {createGrowMakeIntent,processGrowMakeCallback} from '../offering/grow-make.ts'
import {readGrowMakeSchema,readPartialCouponsSQL} from '../offering/sql-source.mjs'
import {simulationConsent} from '../simulation/prerequisites.ts'
import {growMakeHash} from '../offering/provider.ts'
import type {Pool} from '../database/transaction.ts'
const url=new URL(process.env.DATABASE_URL??'')
assert.equal(url.hostname,'127.0.0.1');assert.equal(url.port,'55519');assert.equal(url.pathname,'/task119_t130proof')
assert.equal(process.env.EMAIL_SENDING_ENABLED,'false');assert.match(process.env.NODE_OPTIONS??'',/ci-loopback/)
const db=new pg.Pool({connectionString:url.href}),pool=db as unknown as Pool,run=randomBytes(8).toString('hex')
const config={paymentHost:'sandbox.grow.link',environment:'sandbox' as const,bUrl:'https://hook.eu1.make.com/synthetic-b',aUrl:'https://hook.eu1.make.com/synthetic-a',headerSecret:'local-only-test-header-00000000000000',notifyOrigin:'https://app.example.invalid',creationEnabled:true,requireMobile:true}
const transport={aUrl:config.aUrl,headerSecret:config.headerSecret}
const fixture=JSON.parse(await (await import('node:fs/promises')).readFile(new URL('../docs/specs/fixtures/sandbox-callback-proof130a.json',import.meta.url),'utf8'))
const tables=['users','courses','enrollments','course_consents','payments','coupons','coupon_redemptions']
const bounds=new Map<string,number>()
const hashes=async()=>Promise.all(tables.map(async table=>({table,max:bounds.get(table),...(await db.query(`SELECT count(*)::int count,md5(coalesce(jsonb_agg(to_jsonb(t) ORDER BY id)::text,'[]')) hash FROM ${table} t WHERE id<=$1`,[bounds.get(table)])).rows[0]})))
let bCalls=0,aCalls=0,courseId:number,seq=0
try{
 await db.query(await readGrowMakeSchema())
 await db.query(await readPartialCouponsSQL())
 for(const table of tables)bounds.set(table,Number((await db.query(`SELECT coalesce(max(id),0) n FROM ${table}`)).rows[0].n))
 const before=await hashes();await writeFile(process.env.T130_HASH_REPORT!,JSON.stringify({before},null,2))
 courseId=Math.max(17532,bounds.get('courses')!)+100000
 const slug='synthetic-grow-make-'+run,revision='synthetic-grow-make-'+run
 await db.query(`INSERT INTO offering_policies(key,kind,snapshot,approved_by,approval_reference,published_at) VALUES($1,'consent',$2,'local synthetic proof','tasks#130 local-only source consent reuse',now())`,[revision,JSON.stringify(simulationConsent)])
 await db.query(`INSERT INTO courses(id,title,slug,format,state,commerce_price_minor,commerce_currency,commerce_registration_mode,landing_enabled,landing_published,landing_consent_revision,schedule_payment_requires_dates)
 VALUES($1,'Synthetic Grow Make proof',$2,'document','draft',36000,'ILS','open',true,true,$3,false)`,[courseId,slug,revision])
 const setup=async()=>{
  const n=++seq,email=`t130-${run}-${n}@example.invalid`
  const {rows:[user]}=await db.query("INSERT INTO users(email,name,role,disabled,test_user) VALUES($1,'Synthetic Proof','learner',false,true) RETURNING id",[email])
  const input={slug,revision,ip:'synthetic-'+run+'-'+n,idempotencyKey:growMakeHash(run+':'+n),learnerId:user.id,fields:{firstName:'Synthetic',lastName:'Proof',email,phone:'0500000000',scholarshipCode:null,marketingOptIn:false}}
  return {input,userId:user.id}
 }
 const binding={paymentLinkProcessId:'91604',paymentLinkProcessToken:'0'.repeat(32)}
 const bRequests=new Map<string,Record<string,unknown>>()
 const sendB:typeof fetch=async (_url,options)=>{
  bCalls++;assert.equal(options?.redirect,'error');assert.equal((options?.headers as Record<string,string>)['x-grow-make-secret'],config.headerSecret)
  const request=JSON.parse(String(options?.body));bRequests.set(request.intentId,request)
  const c=await db.connect();try{await c.query('BEGIN');await c.query('SELECT id FROM courses WHERE id=$1 FOR UPDATE NOWAIT',[courseId]);await c.query('ROLLBACK')}finally{c.release()}
  assert.equal((await db.query('SELECT status FROM checkout_intents WHERE id=$1',[request.intentId])).rows[0].status,'created')
  return Response.json({status:1,err:'',...request,...binding,paymentUrl:'https://sandbox.grow.link/synthetic'})
 }
 const create=async(s:Awaited<ReturnType<typeof setup>>,send:typeof fetch=sendB)=>{
  const result=await createGrowMakeIntent(pool,s.input,{config,send});assert.equal(result.ok,true,JSON.stringify(result));if(!result.ok)throw Error('create');return {...s,...result}
 }
 const body=(created:{intentId:string;reference:string},patch:Record<string,unknown>={})=>({...fixture.body,data:{...fixture.body.data,customFields:{cField1:created.reference},transactionId:'t130-'+run+'-'+created.intentId,...binding,...patch}})
 const sendA:typeof fetch=async (_url,options)=>{
  aCalls++;const request=JSON.parse(String(options?.body));assert.deepEqual(Object.keys(request).sort(),['asmachta','fullName','payerPhone','transactionId','transactionToken'])
  return Response.json({status:'1',err:''})
 }
 const callback=async(created:{intentId:string;reference:string},patch:Record<string,unknown>={},send:typeof fetch=sendA,dbPool=pool,now?:string)=>{
  const request=bRequests.get(created.intentId)!;const secret=String(request.notifyUrl).split('/').pop()!
  const checkedSend:typeof fetch=async(url,options)=>{
   assert.equal(Number((await db.query('SELECT count(*) n FROM payments WHERE checkout_intent_id=$1',[created.intentId])).rows[0].n),0,'A before this intent payment commits, including reused transaction IDs across environments')
   return send(url,options)
  }
  return processGrowMakeCallback(dbPool,{secret,body:Buffer.from(JSON.stringify(body(created,patch))),contentType:'application/json',oversized:false},{transport,send:checkedSend,now})
 }
 const access=async(id:number)=>Number((await db.query('SELECT count(*) n FROM enrollments WHERE user_id=$1 AND course_id=$2 AND revoked_at IS NULL',[id,courseId])).rows[0].n)
 // Auth / creation switch deny before B, with no draft intent.
 const denied=await setup(),initialB=bCalls
 for(const input of [{...denied.input,learnerId:4},{...denied.input,fields:{...denied.input.fields,email:'other@example.invalid'}}])assert.equal((await createGrowMakeIntent(pool,input,{config,send:sendB})).ok,false)
 assert.equal((await createGrowMakeIntent(pool,denied.input,{config:{...config,creationEnabled:false},send:sendB})).ok,false)
 assert.equal(bCalls,initialB)
 const first=await create(await setup());const firstB=bCalls
 const refreshed=await createGrowMakeIntent(pool,first.input,{config,send:sendB});assert.equal(refreshed.ok,true);assert.equal(bCalls,firstB)
 assert.equal((await createGrowMakeIntent(pool,{...first.input,idempotencyKey:growMakeHash('refresh:'+run)},{config,send:sendB})).ok,true);assert.equal(bCalls,firstB)
 const replies=await Promise.all(Array.from({length:6},()=>callback(first)))
 assert.ok(replies.every(r=>r.status===200));assert.equal(await access(first.userId),1)
 const approvedCalls=aCalls;await callback(first);assert.equal(aCalls,approvedCalls)
 assert.equal((await callback(first,{sum:'359.99'})).decision?.kind,'conflict');assert.equal(aCalls,approvedCalls)
 assert.equal((await callback(first,{transactionId:'second-'+run})).decision?.reason,'intent_already_used');assert.equal(await access(first.userId),1)
 // Exceptions are durably recorded, but never grant access. Identity/binding never approves.
 for(const patch of [{sum:'359.99'},{statusCode:'1'},{paymentType:'1'},{firstPaymentSum:'1'},{environment:'production'},{paymentLinkProcessToken:'wrong'},{paymentLinkProcessId:'wrong'},{customFields:{cField1:'f'.repeat(32)}}]){
  const c=await create(await setup()),priorA=aCalls;const result=await callback(c,patch);assert.equal(result.decision?.kind,'review');assert.equal(await access(c.userId),0)
  if(patch.paymentType)assert.equal((await db.query('SELECT payment_type FROM payments WHERE checkout_intent_id=$1',[c.intentId])).rows[0].payment_type,patch.paymentType)
  if(patch.paymentLinkProcessToken||patch.paymentLinkProcessId||patch.customFields||patch.environment)assert.equal(aCalls,priorA)
 }
 const late=await create(await setup());assert.equal((await callback(late,{},sendA,pool,'2100-01-01')).decision?.reason,'intent_expired');assert.equal(await access(late.userId),0)
 await create(await setup());const priorA=aCalls
 const wrongSecret=await processGrowMakeCallback(pool,{secret:'f'.repeat(64),body:Buffer.from('{}'),contentType:'application/json',oversized:false},{transport,send:sendA});assert.equal(wrongSecret.status,404);assert.equal(aCalls,priorA)
 // Existing account safeguards are rechecked before enrollment and acknowledgment.
 for(const field of ['disabled','email']){
  const c=await create(await setup()),priorA=aCalls
  if(field==='disabled')await db.query('UPDATE users SET disabled=true WHERE id=$1',[c.userId])
  else await db.query('UPDATE users SET email=$2 WHERE id=$1',[c.userId,`changed-${run}@example.invalid`])
  await callback(c);assert.equal(await access(c.userId),0);assert.equal(aCalls,priorA)
  await callback(c);assert.equal(aCalls,priorA)
 }
 // Lost A response never commits access; redelivery retries the same approval before settlement.
 const lost=await create(await setup());let lostCalls=0
 const lose:typeof fetch=async(u,o)=>{await sendA(u,o);lostCalls++;throw Error('lost response')}
 assert.equal((await callback(lost,{},lose)).status,503);assert.equal(await access(lost.userId),0)
 assert.equal((await callback(lost)).status,200);assert.equal(lostCalls,1);assert.equal(await access(lost.userId),1)
 const failed=await create(await setup());assert.equal((await callback(failed,{},async()=>Response.json({status:'0',err:'rejected'}))).status,503);assert.equal((await callback(failed)).status,200)
 const malformed=await create(await setup());assert.equal((await callback(malformed,{},async()=>Response.json({}))).status,503);assert.equal((await callback(malformed)).status,200)
 // DB rollback preserves no access/use even if external A already succeeded; redelivery can finish.
 const rollback=await create(await setup()),beforeA=aCalls
 const failing={query:db.query.bind(db),connect:async()=>{const c=await db.connect();return {query:(sql:string,args:unknown[])=>{if(sql.startsWith('INSERT INTO payments'))throw Error('injected db failure');return c.query(sql,args)},release:()=>c.release()}}} as unknown as Pool
 await assert.rejects(()=>callback(rollback,{},sendA,failing),/injected db failure/);assert.equal(await access(rollback.userId),0);assert.equal(aCalls,beforeA+1)
 assert.equal((await callback(rollback)).status,200);assert.equal(await access(rollback.userId),1)
 // Form-encoded real fixture shape uses the identical atomic callback path.
 const formCase=await create(await setup()),form=new URLSearchParams()
 const flatten=(value:unknown,key='')=>{if(value!==null&&typeof value==='object')for(const [k,v]of Object.entries(value))flatten(v,key?key+'['+k+']':k);else form.append(key,String(value??''))}
 flatten(body(formCase))
 const formSecret=String(bRequests.get(formCase.intentId)!.notifyUrl).split('/').pop()!
 assert.equal((await processGrowMakeCallback(pool,{secret:formSecret,body:Buffer.from(form.toString()),contentType:'application/x-www-form-urlencoded',oversized:false},{transport,send:sendA})).status,200)
 assert.equal(await access(formCase.userId),1)
 // Duplicate JSON keys cannot be erased by parsing before validation; no A or extra payment.
 const malformedCalls=aCalls
 assert.equal((await processGrowMakeCallback(pool,{secret:formSecret,body:Buffer.from('{"status":"1","status":"0"}'),contentType:'application/json',oversized:false},{transport,send:sendA})).status,400)
 assert.equal(aCalls,malformedCalls)
 // Same provider transaction ID is scoped to its immutable environment.
 const sandbox=await create(await setup()),production=await setup(),crossTx='cross-env-'+run
 const prod=await createGrowMakeIntent(pool,production.input,{config:{...config,environment:'production',paymentHost:'pay.grow.link'},send:async(u,o)=>{
  const response=await sendB(u,o);return Response.json({...await response.json(),paymentUrl:'https://pay.grow.link/synthetic'})
 }})
 assert.equal(prod.ok,true);if(!prod.ok)throw Error('production mock')
 await callback(sandbox,{transactionId:crossTx});await callback(prod,{transactionId:crossTx})
 assert.equal(Number((await db.query("SELECT count(*) n FROM payments WHERE provider='grow_make' AND transaction_id=$1",[crossTx])).rows[0].n),2)
 assert.equal(await access(sandbox.userId),1);assert.equal(await access(production.userId),1)
 // Uncertain B outcomes retain one unique intent, never retry creation.
 for(const send of [async()=>new Response('Accepted'),async()=>{throw Error('timeout')}]){
  const c=await setup();let calls=0;const uncertain:typeof fetch=async()=>{calls++;return send()}
  assert.equal((await createGrowMakeIntent(pool,c.input,{config,send:uncertain})).ok,false)
  assert.equal((await createGrowMakeIntent(pool,c.input,{config,send:uncertain})).ok,false);assert.equal(calls,1)
  assert.equal((await createGrowMakeIntent(pool,{...c.input,idempotencyKey:growMakeHash('uncertain-refresh:'+c.input.idempotencyKey)},{config,send:uncertain})).ok,false);assert.equal(calls,1)
 }
 // Concurrent creation: pending claim is not a second B call.
 const concurrent=await setup();let release!:()=>void,entered!:()=>void
 const started=new Promise<void>(r=>entered=r),hold=new Promise<void>(r=>release=r)
 const pending=createGrowMakeIntent(pool,concurrent.input,{config,send:async(u,o)=>{entered();await hold;return sendB(u,o)}})
 await started;assert.equal((await createGrowMakeIntent(pool,concurrent.input,{config,send:sendB})).ok,false);release();assert.equal((await pending).ok,true)
 // Early callback before binding: review retained and no A/access; creation cannot expose a link.
 const early=await setup();const earlyA=aCalls
 const result=await createGrowMakeIntent(pool,early.input,{config,send:async(u,o)=>{
  const req=JSON.parse(String(o?.body));bRequests.set(req.intentId,req)
  const response=await callback({intentId:req.intentId,reference:req.registrationId});assert.equal(response.decision?.reason,'callback_before_binding')
  return sendB(u,o)
 }})
 assert.equal(result.ok,false);assert.equal(await access(early.userId),0);assert.equal(aCalls,earlyA)
 const after=await hashes();assert.deepEqual(after,before,'every pre-existing row preserved')
 const cms=(await db.query('SELECT id,commerce_price_minor,commerce_registration_mode,landing_consent_revision FROM courses WHERE id=8')).rows[0]
 await writeFile(process.env.T130_HASH_REPORT!,JSON.stringify({before,after,cms,run,bCalls,aCalls,result:'PASS'},null,2))
 console.log('PASS mocked B → app → A; identity/creation switch; refresh/concurrent creation; concurrent duplicate/access once; changed evidence/second transaction; amount/status/binding/secret; late/early; B Accepted/timeout; atomic rollback; A failure/lost response/redelivery; all pre-existing rows unchanged')
}finally{await db.end()}
