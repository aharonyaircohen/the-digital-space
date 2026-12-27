import assert from 'node:assert/strict'
import test from 'node:test'
import {createRequire} from 'node:module'
import {build} from 'esbuild'
import {activationReady,reportingPolicy,PRODUCTION_ORIGIN,STAGING_ORIGIN} from '../waitlist/policy.ts'
import {clientIP,rateToken} from '../waitlist/rate.ts'
import {handleSubmit,sameOrigin} from '../waitlist/service.ts'

const ORIGIN = PRODUCTION_ORIGIN
const rateFixture = 'synthetic-production-rate-fixture-32-characters'
const prodEnv = Object.freeze({
  APP_ENV: 'production',
  RENDER: 'true',
  WAITLIST_TRUST_RENDER_PROXY: 'true',
  WAITLIST_ENABLED: 'true',
  EMAIL_SENDING_ENABLED: 'false',
  WAITLIST_ORIGIN: ORIGIN,
  SERVER_URL: ORIGIN,
  WAITLIST_RATE_SECRET: rateFixture,
  WAITLIST_EXCLUDED_EMAILS: 'excluded@example.invalid',
})
const trustedEnv = Object.freeze({...prodEnv, RENDER: 'true', WAITLIST_TRUST_RENDER_PROXY: 'true'})
const localEnv = Object.freeze({
  APP_ENV: 'local',
  WAITLIST_ENABLED: 'true',
  EMAIL_SENDING_ENABLED: 'false',
  WAITLIST_ORIGIN: 'http://127.0.0.1:8866',
  WAITLIST_RATE_SECRET: rateFixture,
  WAITLIST_EXCLUDED_EMAILS: 'excluded@example.invalid',
})
const stagingEnv = Object.freeze({...localEnv, APP_ENV: 'staging', WAITLIST_ORIGIN: STAGING_ORIGIN})

test('production activation accepts only canonical origin and canonical server URLs',()=>{
 assert.equal(activationReady(prodEnv),true)
 assert.equal(activationReady({...prodEnv,NEXT_PUBLIC_SERVER_URL:ORIGIN}),true)
 for(const env of [
  {...prodEnv,WAITLIST_ORIGIN:undefined},
  {...prodEnv,WAITLIST_ORIGIN:`${ORIGIN}/`},
  {...prodEnv,WAITLIST_ORIGIN:'http://gameofcreation.tech'},
  {...prodEnv,WAITLIST_ORIGIN:'https://www.gameofcreation.tech'},
  {...prodEnv,WAITLIST_ORIGIN:'https://GAMEOFCREATION.TECH'},
  {...prodEnv,WAITLIST_ORIGIN:'https://gameofcreation.tech.evil.invalid'},
  {...prodEnv,WAITLIST_ORIGIN:STAGING_ORIGIN},
  {...prodEnv,SERVER_URL:undefined},
  {...prodEnv,SERVER_URL:`${ORIGIN}/`},
  {...prodEnv,SERVER_URL:STAGING_ORIGIN},
  {...prodEnv,NEXT_PUBLIC_SERVER_URL:'https://evil.invalid'},
  {...prodEnv,NEXT_PUBLIC_SERVER_URL:`${ORIGIN}/`},
  {...prodEnv,NEXT_PUBLIC_SERVER_URL:''},
  {...prodEnv,APP_ENV:undefined},
  {...prodEnv,APP_ENV:'staging'},
  {...prodEnv,APP_ENV:'local'},
  {...prodEnv,APP_ENV:'Production'},
 ])assert.equal(activationReady(env),false)
 assert.equal(activationReady(localEnv),true)
 assert.equal(activationReady(stagingEnv),true)
 assert.equal(activationReady({...localEnv,WAITLIST_ORIGIN:ORIGIN,SERVER_URL:ORIGIN}),false)
 assert.equal(activationReady({...stagingEnv,WAITLIST_ORIGIN:ORIGIN,SERVER_URL:ORIGIN}),false)
})

test('existing activation requirements and fail-closed feature flags',()=>{
 for(const env of [
  {...prodEnv,RENDER:undefined},
  {...prodEnv,RENDER:'false'},
  {...prodEnv,WAITLIST_TRUST_RENDER_PROXY:undefined},
  {...prodEnv,WAITLIST_TRUST_RENDER_PROXY:'false'},
  {...prodEnv,WAITLIST_ENABLED:'false'},
  {...prodEnv,WAITLIST_ENABLED:undefined},
  {...prodEnv,EMAIL_SENDING_ENABLED:'true'},
  {...prodEnv,EMAIL_SENDING_ENABLED:undefined},
  {...prodEnv,WAITLIST_RATE_SECRET:'a'.repeat(31)},
  {...prodEnv,WAITLIST_RATE_SECRET:undefined},
  {...prodEnv,WAITLIST_EXCLUDED_EMAILS:undefined},
  {...prodEnv,WAITLIST_EXCLUDED_EMAILS:'a***@gmail.com'},
 ])assert.equal(activationReady(env),false)
 assert.equal(activationReady({...prodEnv,EMAIL_TEST_SEND_ENABLED:'false',WAITLIST_CONVERSION_ENABLED:'false'}),true)
 assert.throws(()=>reportingPolicy({...prodEnv,WAITLIST_EXCLUDED_EMAILS:undefined}))
})

test('production clientIP trusts only rightmost valid Render-appended IPv4 or IPv6',()=>{
 for(const ip of ['203.0.113.42','198.51.100.7','2001:db8::1','2001:db8:85a3::8a2e:370:7334','::1','::ffff:192.0.2.128','0.0.0.0']){
  assert.equal(clientIP(new Headers({'x-forwarded-for':ip}),trustedEnv),ip)
 }
 assert.equal(clientIP(new Headers({'x-forwarded-for':'203.0.113.1, 10.0.0.5, 198.51.100.23'}),trustedEnv),'198.51.100.23')
 assert.equal(clientIP(new Headers({'x-forwarded-for':'198.51.100.23, 2001:db8::dead'}),trustedEnv),'2001:db8::dead')
 for(const value of ['','   ','not-an-ip','999.999.999.999','1.2.3.4:8080','1.2.3.4/24','1.2.3','[2001:db8::1]','2001:db8::1%eth0','unknown','198.51.100.23,','198.51.100.23, ','198.51.100.23, unknown','198.51.100.23, 999.999.999.999','198.51.100.23, [2001:db8::1]']){
  assert.equal(clientIP(new Headers({'x-forwarded-for':value}),trustedEnv),null)
 }
 assert.equal(clientIP(new Headers(),trustedEnv),null)
 assert.equal(clientIP(new Headers({'x-real-ip':'203.0.113.42',Forwarded:'for=203.0.113.42'}),trustedEnv),null)
 assert.equal(clientIP(new Headers({'x-forwarded-for':'198.51.100.23, 203.0.113.42','x-real-ip':'10.0.0.1',Forwarded:'for=10.0.0.1'}),trustedEnv),'203.0.113.42')
})

test('production clientIP fails closed without explicit trust configuration',()=>{
 const headers=new Headers({'x-forwarded-for':'203.0.113.42, 198.51.100.23'})
 for(const env of [
  {},
  {...prodEnv,WAITLIST_TRUST_RENDER_PROXY:undefined},
  {...trustedEnv,APP_ENV:undefined},
  {...trustedEnv,APP_ENV:'staging'},
  {...trustedEnv,APP_ENV:'local'},
  {...trustedEnv,RENDER:undefined},
  {...trustedEnv,RENDER:'false'},
  {...trustedEnv,RENDER:'1'},
  {...trustedEnv,WAITLIST_TRUST_RENDER_PROXY:undefined},
  {...trustedEnv,WAITLIST_TRUST_RENDER_PROXY:'false'},
  {...trustedEnv,WAITLIST_TRUST_RENDER_PROXY:'1'},
  {...trustedEnv,WAITLIST_ORIGIN:STAGING_ORIGIN},
  {...trustedEnv,WAITLIST_ORIGIN:`${ORIGIN}/`},
  {...trustedEnv,SERVER_URL:undefined},
  {...trustedEnv,SERVER_URL:`${ORIGIN}/`},
  {...trustedEnv,SERVER_URL:STAGING_ORIGIN},
  {...trustedEnv,NEXT_PUBLIC_SERVER_URL:'https://evil.invalid'},
 ])assert.equal(clientIP(headers,env),env.APP_ENV==='production'?null:'unknown')
 const keys=['APP_ENV','RENDER','WAITLIST_TRUST_RENDER_PROXY','WAITLIST_ORIGIN','SERVER_URL','NEXT_PUBLIC_SERVER_URL']
 const prior=new Map(keys.map(key=>[key,process.env[key]]))
 try{
  for(const key of keys)delete process.env[key]
  assert.equal(clientIP(headers),'unknown')
  Object.assign(process.env,trustedEnv)
  assert.equal(clientIP(headers),'198.51.100.23')
 }finally{
  for(const [key,value] of prior){if(value===undefined)delete process.env[key];else process.env[key]=value}
 }
})

test('staging clientIP requires its configured origin and canonical production origin never activates local/staging',()=>{
 const stagingTrusted={APP_ENV:'staging',WAITLIST_ORIGIN:STAGING_ORIGIN,WAITLIST_TRUST_RENDER_PROXY:'true'}
 assert.equal(clientIP(new Headers({'x-forwarded-for':'10.0.0.1, 203.0.113.9'}),stagingTrusted),'203.0.113.9')
 assert.equal(clientIP(new Headers({'x-forwarded-for':'203.0.113.9, invalid'}),stagingTrusted),'unknown')
 assert.equal(clientIP(new Headers({'x-forwarded-for':'203.0.113.9'}),{APP_ENV:'staging'}),'unknown')
 assert.equal(activationReady({...stagingEnv,WAITLIST_ORIGIN:ORIGIN,SERVER_URL:ORIGIN}),false)
})

test('distinct production client IPs remain separate',()=>{
 const a=clientIP(new Headers({'x-forwarded-for':'198.51.100.23, 203.0.113.10'}),trustedEnv)
 const b=clientIP(new Headers({'x-forwarded-for':'198.51.100.23, 2001:db8::42'}),trustedEnv)
 assert.equal(a,'203.0.113.10')
 assert.equal(b,'2001:db8::42')
 assert.notEqual(a,b)
 const prior=process.env.WAITLIST_RATE_SECRET
 process.env.WAITLIST_RATE_SECRET=rateFixture
 try{
  assert.notEqual(rateToken('ip',a),rateToken('ip',b))
  assert.equal(rateToken('ip',a),rateToken('ip','203.0.113.10'))
 }finally{
  if(prior===undefined)delete process.env.WAITLIST_RATE_SECRET;else process.env.WAITLIST_RATE_SECRET=prior
 }
})

test('service.sameOrigin enforces strict production origins',()=>{
 sameOrigin({headers:new Headers({origin:ORIGIN,'sec-fetch-site':'same-origin'})},ORIGIN)
 for(const headers of [
  {},
  {origin:'null'},
  {origin:ORIGIN},
  {origin:ORIGIN,'sec-fetch-site':'cross-site'},
  {origin:ORIGIN,'sec-fetch-site':'same-site'},
  {origin:'https://evil.invalid','sec-fetch-site':'same-origin'},
  {origin:`${ORIGIN}/`,'sec-fetch-site':'same-origin'},
  {origin:'http://gameofcreation.tech','sec-fetch-site':'same-origin'},
  {origin:'https://www.gameofcreation.tech','sec-fetch-site':'same-origin'},
  {origin:STAGING_ORIGIN,'sec-fetch-site':'same-origin'},
 ])assert.throws(()=>sameOrigin({headers:new Headers(headers)},ORIGIN))
 assert.throws(()=>sameOrigin({headers:new Headers({origin:ORIGIN,'sec-fetch-site':'same-origin'})},STAGING_ORIGIN))
})

test('two production clients each retain their own five-submission admission budget',async()=>{
 const {admit}=await import('../waitlist/rate.ts')
 const prior={rate:process.env.WAITLIST_RATE_SECRET,global:process.env.WAITLIST_GLOBAL_LIMIT}
 process.env.WAITLIST_RATE_SECRET=rateFixture
 process.env.WAITLIST_GLOBAL_LIMIT='1000'
 const counters=new Map()
 const connection={release(){},async query(sql,values){
  if(sql.startsWith('INSERT INTO waitlist_rate_buckets')){
   const count=(counters.get(values[0])||0)+1
   counters.set(values[0],count)
   return {rows:[{count}]}
  }
  return {rows:[]}
 }}
 const pool={connect:async()=>connection}
 try{
  const ips=['203.0.113.10','2001:db8::42'].map(ip=>clientIP(new Headers({'x-forwarded-for':'192.0.2.1, '+ip}),trustedEnv))
  assert.ok(ips.every(ip=>ip!==null && ip!=='unknown'))
  for(const ip of ips){
   for(let n=0;n<5;n++)assert.equal(await admit(pool,ip,5),true)
   assert.equal(await admit(pool,ip,5),false)
  }
 }finally{
  for(const [key,value]of [['WAITLIST_RATE_SECRET',prior.rate],['WAITLIST_GLOBAL_LIMIT',prior.global]]){
   if(value===undefined)delete process.env[key];else process.env[key]=value
  }
 }
})

test('paid provider redirects remain hard-disabled regardless of environment flags',async()=>{
 const {correlationReady,checkoutProviderUrl,providerReference}=await import('../offering/provider.ts')
 assert.equal(correlationReady,false)
 assert.equal(checkoutProviderUrl('https://pay.grow.link/example','synthetic-intent'),null)
 assert.deepEqual(providerReference({id:'synthetic-intent'}),{kind:'missing'})
})

function withProductionEnv(work) {
 const values={...prodEnv,NEXT_PUBLIC_SERVER_URL:undefined,EMAIL_TEST_SEND_ENABLED:'false',WAITLIST_CONVERSION_ENABLED:'false',WAITLIST_GLOBAL_LIMIT:'1000'}
 const prior=new Map(Object.keys(values).map(key=>[key,process.env[key]]))
 for(const [key,value] of Object.entries(values)){
  if(value===undefined)delete process.env[key];else process.env[key]=value
 }
 return Promise.resolve().then(work).finally(()=>{
  for(const [key,value] of prior){if(value===undefined)delete process.env[key];else process.env[key]=value}
 })
}
function productionRequest(forwarded,accept='application/json') {
 const headers={origin:ORIGIN,'sec-fetch-site':'same-origin','content-type':'application/json',accept}
 if(forwarded!==undefined)headers['x-forwarded-for']=forwarded
 return new Request(ORIGIN+'/courses/demo/waitlist/submit',{
  method:'POST',headers,body:JSON.stringify({fullName:'Fixture',email:'fixture@example.invalid'}),
 })
}
test('production submission rejects unresolved proxy identity before any admission or database access',()=>withProductionEnv(async()=>{
 let accesses=0
 const pool=new Proxy({}, {get(){accesses++;throw new Error('Database must not be accessed')}})
 for(const forwarded of [undefined,'','invalid','999.999.999.999','203.0.113.1,','203.0.113.1, invalid','203.0.113.1, [2001:db8::1]','2001:db8::1%eth0']){
  for(const accept of ['application/json','text/html']){
   const response=await handleSubmit(productionRequest(forwarded,accept),pool,'demo')
   assert.equal(response.status,503)
   assert.deepEqual(await response.json(),{ok:false,error:'waitlist_unavailable'})
   assert.equal(response.headers.get('cache-control'),'private, no-store')
  }
 }
 assert.equal(accesses,0)
}))
test('production submission gives valid distinct clients five admissions and lead creations each',()=>withProductionEnv(async()=>{
 const counters=new Map()
 let leads=0
 const connection={release(){},async query(sql,values){
  if(sql.startsWith('INSERT INTO waitlist_rate_buckets')){
   const count=(counters.get(values[0])||0)+1
   counters.set(values[0],count)
   return {rows:[{count}]}
  }
  if(sql.startsWith('SELECT * FROM courses WHERE slug='))return {rows:[{id:1,landing_enabled:true,landing_published:true}]}
  if(sql.startsWith('SELECT * FROM course_registration_policies'))return {rows:[{mode:'waitlist'}]}
  if(sql.startsWith('SELECT wording_version'))return {rows:[{wording_version:'fixture'}]}
  if(sql.startsWith('INSERT INTO course_waitlist_entries'))return {rows:[{id:++leads}]}
  return {rows:[]}
 }}
 const pool={connect:async()=>connection}
 for(const ip of ['203.0.113.10','2001:db8::42']){
  for(let n=0;n<5;n++){
   const response=await handleSubmit(productionRequest('192.0.2.1, '+ip),pool,'demo')
   assert.equal(response.status,200)
   assert.deepEqual(await response.json(),{ok:true})
  }
  const before=leads
  const response=await handleSubmit(productionRequest('192.0.2.1, '+ip),pool,'demo')
  assert.equal(response.status,429)
  assert.equal(leads,before)
 }
 assert.equal(leads,10)
}))


test('HTTP route rejects unresolved Production identity without initializing Payload or reading the body',()=>withProductionEnv(async()=>{
 const result=await build({
  entryPoints:['app/(landing)/courses/[slug]/waitlist/submit/route.ts'],
  bundle:true,write:false,platform:'node',format:'cjs',logLevel:'silent',
  plugins:[{name:'inert-payload',setup(builder){
   builder.onResolve({filter:/^(payload|@payload-config)$/},args=>({path:args.path,namespace:'fixture'}))
   builder.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:args.path==='payload'
    ? 'export async function getPayload(){ throw new Error("Payload must not initialize") }'
    : 'export default {}',loader:'js'}))
  }}],
 })
 const routeModule={exports:{}}
 new Function('module','exports','require',result.outputFiles[0].text)(routeModule,routeModule.exports,createRequire(import.meta.url))
 for(const forwarded of [undefined,'invalid','203.0.113.1,','2001:db8::1%eth0']){
  const request=productionRequest(forwarded)
  Object.defineProperty(request,'body',{get(){throw new Error('Body must not be read')}})
  const response=await routeModule.exports.POST(request,{params:Promise.resolve({slug:'demo'})})
  assert.equal(response.status,503)
  assert.deepEqual(await response.json(),{ok:false,error:'waitlist_unavailable'})
 }
}))


test('waitlist intake enforces both independent safety flags in every environment',()=>{
 for(const env of [localEnv,stagingEnv,prodEnv]){
  for(const flag of ['EMAIL_TEST_SEND_ENABLED','WAITLIST_CONVERSION_ENABLED']){
   const other=flag==='EMAIL_TEST_SEND_ENABLED'?'WAITLIST_CONVERSION_ENABLED':'EMAIL_TEST_SEND_ENABLED'
   for(const value of [undefined,'false'])assert.equal(activationReady({...env,[other]:'false',[flag]:value}),true,`${env.APP_ENV}: ${flag} permits disabled default`)
   for(const value of ['true','1','TRUE','','False',' false','false '])assert.equal(activationReady({...env,[other]:'false',[flag]:value}),false,`${env.APP_ENV}: ${flag} rejects ${JSON.stringify(value)}`)
  }
  assert.equal(activationReady({...env,EMAIL_TEST_SEND_ENABLED:'true',WAITLIST_CONVERSION_ENABLED:'true'}),false)
 }
})
