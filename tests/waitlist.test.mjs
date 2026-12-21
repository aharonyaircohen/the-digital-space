import assert from 'node:assert/strict'
import test from 'node:test'
import {normalizeName,normalizeEmail,normalizeContactPhone} from '../waitlist/normalize.ts'
import {submissionSchema,configurationSchema} from '../waitlist/schema.ts'
import {activationReady,reportingPolicy,reportingWhere,reportingSQL} from '../waitlist/policy.ts'
import {encodeCsv} from '../shared/csv.ts'
import {sameOrigin,boundedBody,handleSubmit,parseJSON} from '../waitlist/service.ts'
import {waitlistEndpoints} from '../waitlist/endpoints.ts'
import {WaitlistEntries,StatusEvents} from '../waitlist/model.ts'
const base={fullName:'שם סינתטי',email:'qa@example.invalid'}
test('name normalization preserves natural Hebrew and Unicode; rejects controls',()=>{
 assert.equal(normalizeName('  שָׁלוֹם   עולם  '),'שָׁלוֹם עולם')
 assert.equal(normalizeName('Jose\u0301'),'José')
 for(const value of ['','  ','x\u202ey','x\ny','x'.repeat(121)])assert.throws(()=>normalizeName(value))
})
test('contacts: either or both, IDNA, Israel/international, no Gmail rewriting',()=>{
 assert.equal(normalizeEmail(' USER@BÜCHER.EXAMPLE.INVALID '),'user@xn--bcher-kva.example.invalid')
 assert.notEqual(normalizeEmail('u+one@example.invalid'),normalizeEmail('u+two@example.invalid'))
 assert.equal(normalizeContactPhone('054-1234567'),'+972541234567')
 assert.equal(normalizeContactPhone('+1 (202) 555-0123'),'+12025550123')
 assert.equal(submissionSchema.parse({fullName:'שם',phone:'0541234567'}).email,null)
 assert.equal(submissionSchema.parse(base).phone,null)
 assert.ok(submissionSchema.safeParse({...base,phone:'+12025550123'}).success)
 for(const input of [{fullName:'שם'}, {...base,phone:'123'}, {...base,email:'invalid'}, {...base,email:'x..x@example.invalid'},{...base,status:'converted'},{...base,utmSource:'x\u2066y'}])assert.equal(submissionSchema.safeParse(input).success,false)
 for(const phone of ['2025550123','+972123','0541234567 ext 2'])assert.throws(()=>normalizeContactPhone(phone))
})
test('reporting and activation fail closed for absent/masked identity and production',()=>{
 for(const env of [{},{WAITLIST_EXCLUDED_EMAILS:'a***@gmail.com'},{WAITLIST_EXCLUDED_EMAILS:'bad'}])assert.throws(()=>reportingPolicy(env))
 const env={APP_ENV:'local',WAITLIST_ENABLED:'true',EMAIL_SENDING_ENABLED:'false',WAITLIST_ORIGIN:'http://127.0.0.1:8866',WAITLIST_RATE_SECRET:'a'.repeat(32),WAITLIST_EXCLUDED_EMAILS:'excluded@example.invalid',WAITLIST_EXCLUDED_ENTRY_IDS:'42'}
 assert.equal(activationReady(env),true)
 assert.equal(activationReady({...env,APP_ENV:'production'}),false)
 assert.equal(activationReady({...env,EMAIL_SENDING_ENABLED:'true'}),false)
 assert.deepEqual(reportingPolicy(env).ids,[42]);assert.ok(reportingWhere(env).and)
 assert.ok(reportingSQL('e',2,env).text.includes('$3::text[]'))
})
test('CSV shared encoder protects every string column including phones/formulas',()=>{
 const csv=encodeCsv(['name','phone'],[[' \t=1+1','+972541234567'],['line\n"עברית"','@SUM(A1)'],['-2','\nformula']])
 assert.ok(csv.startsWith('\ufeff'));assert.ok(csv.includes('"\' \t=1+1"'));assert.ok(csv.includes('"\'+972'));assert.ok(csv.includes('"line\n""עברית"""'));assert.ok(csv.endsWith('\r\n'))
})
test('strict origin, metadata, body ceiling and invalid encoding',async()=>{
 sameOrigin({headers:new Headers({origin:'http://127.0.0.1:8866','sec-fetch-site':'same-origin'})},'http://127.0.0.1:8866')
 for(const h of [{},{origin:'null'},{origin:'https://evil.invalid','sec-fetch-site':'same-origin'}])assert.throws(()=>sameOrigin({headers:new Headers(h)},'http://127.0.0.1:8866'))
 await assert.rejects(()=>boundedBody(new Request('http://127.0.0.1',{method:'POST',body:'x'.repeat(8193)})),e=>e.status===413)
})
test('all private endpoints reject anonymous, learner, disabled admin before DB',async()=>{
 for(const endpoint of waitlistEndpoints)for(const user of [null,{id:5,role:'learner'},{id:6,role:'admin',disabled:true}]){
  const response=await endpoint.handler({user,headers:new Headers(),payload:{db:{pool:{query(){throw Error('must not query')}}}}})
  assert.equal(response.status,403)
 }
 assert.equal(await WaitlistEntries.access.read({req:{user:null}}),false)
 assert.equal(await StatusEvents.access.read({req:{user:{role:'admin'}}}),false)
})
test('configuration copy is plain, bounded and rejects unapproved dash characters',()=>{
 const config={headline:'כותרת',shortDescription:'תיאור',confirmationMessage:'תודה',wordingVersion:'v1',expectedRevision:0}
 assert.equal(configurationSchema.safeParse(config).success,true)
 assert.equal(configurationSchema.safeParse({...config,headline:'א—ב'}).success,false)
})
test('public disabled feature returns sanitized error without querying DB',async()=>{
 const old=process.env.WAITLIST_ENABLED;process.env.WAITLIST_ENABLED='false'
 try{const response=await handleSubmit(new Request('http://127.0.0.1',{method:'POST',body:'x'}),{},'demo');assert.equal(response.status,503);assert.deepEqual(await response.json(),{ok:false,error:'waitlist_unavailable'})}finally{if(old===undefined)delete process.env.WAITLIST_ENABLED;else process.env.WAITLIST_ENABLED=old}
})

test('JSON repeated keys reject, escaped string contents remain plain data',()=>{
 assert.throws(()=>parseJSON('{"email":"a@example.invalid","email":"b@example.invalid"}'))
 assert.deepEqual(parseJSON(JSON.stringify({fullName:'Quoted \"name\": value'})),{fullName:'Quoted \"name\": value'})
})

test('native distinct reads require enabled admin even with Local API override',async()=>{
 const hook=WaitlistEntries.hooks.beforeOperation[0]
 for(const user of [undefined,{role:'learner'},{role:'admin',disabled:true}]){
  assert.throws(()=>hook({operation:'readDistinct',args:{overrideAccess:true},req:{user}}),e=>e.status===403)
 }
 const args={overrideAccess:true};hook({operation:'readDistinct',args,req:{user:{role:'admin',disabled:false}}});assert.equal(args.overrideAccess,false)
})
test('global capacity counts requests once and never silently suppresses new contacts',async()=>{
 const {admit,admitContact}=await import('../waitlist/rate.ts')
 const prior={secret:process.env.WAITLIST_RATE_SECRET,limit:process.env.WAITLIST_GLOBAL_LIMIT}
 process.env.WAITLIST_RATE_SECRET='synthetic-rate-secret-32-characters';process.env.WAITLIST_GLOBAL_LIMIT='2'
 const counters=new Map();const connection={release(){},async query(sql,values){
  if(sql.startsWith('INSERT INTO waitlist_rate_buckets')){const count=(counters.get(values[0])||0)+1;counters.set(values[0],count);return {rows:[{count}]}}
  return {rows:[]}
 }}
 const pool={connect:async()=>connection}
 try{
  for(const key of ['first','second']){assert.equal(await admit(pool,key,5),true);assert.equal(await admitContact(pool,[key+'@example.invalid','+12025550'+(key==='first'?'101':'102')]),true)}
  assert.equal(await admit(pool,'third',5),false)
  assert.equal([...counters.keys()].some(key=>key.startsWith('contact:global:')),false)
 }finally{for(const [key,value]of [['WAITLIST_RATE_SECRET',prior.secret],['WAITLIST_GLOBAL_LIMIT',prior.limit]]){if(value===undefined)delete process.env[key];else process.env[key]=value}}
})
