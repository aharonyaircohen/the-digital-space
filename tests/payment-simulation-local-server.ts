/** Local dump proof: real OAuth handlers/store and KOD134 code, no provider.
 * The test harness supplies a loopback OAuth origin and strategy because the
 * production Google seam deliberately refuses all local origins. */
import assert from 'node:assert/strict'
import {getPayload} from 'payload'
import config from '../payload.config'
import next from 'next'
import {createServer} from 'node:http'
import {buildGoogleHandlers} from '../auth/google-handlers.ts'
import {store,qualifySimulationLearner} from '../auth/google-store.ts'
import {qaSignInGuard,qaExchangeMockCode,qaVerifyMockCredential} from '../auth/google-qa.ts'
import {googleSessionCookie,requestCookie} from '../auth/google-tokens.ts'
const url=new URL(process.env.DATABASE_URL||'')
assert.equal(url.hostname,'127.0.0.1');assert.equal(url.port,'55519');assert.match(url.pathname,/^\/task119(?:_[a-z0-9]+)?$/)
assert.equal(process.env.APP_ENV,'local');assert.equal(process.env.EMAIL_SENDING_ENABLED,'false');assert.equal(process.env.WAITLIST_CONVERSION_ENABLED,'false')
const payload=await getPayload({config}),sessions=store(payload),origin='http://127.0.0.1:8919'
const proofEnv={APP_ENV:'staging',RENDER:'true',RENDER_SERVICE_ID:'srv-dc3hk5gu01pc73emb7n0',RENDER_EXTERNAL_HOSTNAME:'course-hub-private-preview.onrender.com',QA_GOOGLE_MOCK_ENABLED:'true',PAYMENT_SIMULATION_ENABLED:'true',EMAIL_SENDING_ENABLED:'false',EMAIL_TRANSPORT:'capture',EMAIL_CAPTURE_DIR:'/tmp/task119-unused-capture'}
// Only the harness changes its in-memory strategy; no application guard or DB config is relaxed.
payload.authStrategies=payload.authStrategies.map(strategy=>strategy.name!=='google-learner-session'?strategy:{name:strategy.name,authenticate:async({headers})=>{
 const cookie=requestCookie({headers},googleSessionCookie),id=cookie?await sessions.userID(cookie):null
 if(!id)return {user:null}
 const user=await payload.findByID({collection:'users',id,depth:0,overrideAccess:true})
 return {user:{...user,collection:'users',_strategy:'google-learner-session'}}
}})
const handlers=buildGoogleHandlers({config:()=>({origin,clientID:'kod134-qa-client',clientSecret:'local-proof-oauth-state-secret'}),audit:()=>{},
 exchange:async(code,verifier,cfg)=>{const token=qaExchangeMockCode(code,verifier,cfg);if(!token)throw Error('mock-refused');return token},
 verify:async(token,aud)=>{const claims=qaVerifyMockCredential(token,aud);if(!claims)throw Error('mock-refused');return claims},
 store:async()=>({...sessions,signIn:async(identity,previousHash,intent)=>{
  const refusal=await qaSignInGuard(identity,async email=>(await payload.db.pool.query('SELECT id,role,disabled,google_subject FROM users WHERE lower(btrim(email))=$1',[email])).rows)
  if(refusal)return refusal
  const result=await sessions.signIn(identity,previousHash,intent)
  if('id' in result)await qualifySimulationLearner(payload.db.pool,result.id,identity,proofEnv)
  return result
 }})})
const app=next({dev:process.env.TASK119_DEV==='true',hostname:'127.0.0.1',port:8919,webpack:true})
await app.prepare()
const handle=app.getRequestHandler()
const server=createServer(async(req,res)=>{
 try{
 const path=new URL(req.url||'/',origin).pathname
 if(path==='/auth/google/attempt'||path==='/auth/google/callback'){
  const request=new Request(origin+req.url,{method:req.method,headers:req.headers as HeadersInit})
  const response=await (path.endsWith('attempt')?handlers.attempt(request):handlers.callback(request))
  res.statusCode=response.status
  for(const [key,value]of response.headers)if(key!=='set-cookie')res.setHeader(key,value)
  res.setHeader('Set-Cookie',response.headers.getSetCookie());res.end(await response.text());return
 }
 await handle(req,res)
 }catch{res.statusCode=500;res.end('Local proof unavailable')}
})
await new Promise<void>(resolve=>server.listen(8919,'127.0.0.1',resolve))
console.log('TASK119_LOCAL_READY conversion=false; loopback OAuth harness; no course fixtures')
await new Promise(()=>{})
