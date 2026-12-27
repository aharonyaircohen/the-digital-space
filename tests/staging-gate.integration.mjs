import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {randomBytes, scryptSync} from 'node:crypto'
import {readdirSync, writeFileSync} from 'node:fs'
import {request as httpRequest} from 'node:http'
import {setTimeout as delay} from 'node:timers/promises'
import {gateHost, gateOrigin, csrfCookie, sessionCookie} from '../staging/gate/config.ts'

// Real next build/start proof, not a mock HTTP handler. This script uses no DB
// mutations. Public authenticated pages may use a separately seeded owned DB.
const port = Number(process.env.GATE_TEST_PORT || 8892)
const password = 'synthetic-preview-fixture'
const salt = randomBytes(16)
const credentials = {
  STAGING_GATE_PASSWORD_HASH: 'scrypt$16384$8$1$'+salt.toString('hex')+'$'+scryptSync(password,salt,32).toString('hex'),
  STAGING_GATE_COOKIE_SECRET: randomBytes(32).toString('hex'),
}
const common = {...process.env, NODE_ENV:'production', APP_ENV:'staging', RENDER:'true', RENDER_SERVICE_ID:'srv-dc3hk5gu01pc73emb7n0',RENDER_EXTERNAL_HOSTNAME:gateHost,
  SERVER_URL:gateOrigin, PAYLOAD_MEDIA_DIR:'/tmp/gate-synthetic-media', DATABASE_URL:'postgres://fixture:fixture@dpg-gatefixture-a:55991/gate_fixture', PAYLOAD_SECRET:randomBytes(32).toString('hex'),
  EMAIL_SENDING_ENABLED:'false', NEXT_TELEMETRY_DISABLED:'1', ...credentials}
let server
let output=''
const results=[]
async function start(overrides) {
  const env={...common,...overrides}
  for(const key of Object.keys(env))if(env[key]===undefined)delete env[key]
  output=''
  server=spawn(process.execPath,['staging/start-server.mjs','--hostname','127.0.0.1','--port',String(port)],{env,stdio:['ignore','pipe','pipe']})
  server.stdout.on('data',data=>{output+=data});server.stderr.on('data',data=>{output+=data})
  for(let i=0;i<100;i++) {
    if(server.exitCode!==null) { console.error(output); throw Error('Next process exited before readiness') }
    try {await send('/healthz');return}catch{}
    await delay(100)
  }
  throw Error('Next readiness timeout')
}
async function stop() {
  if(!server||server.exitCode!==null)return
  const stopped=new Promise(resolve=>server.once('exit',resolve));server.kill('SIGTERM');await stopped
}
function send(path,{method='GET',headers={},body}={}) {
  return new Promise((resolve,reject)=>{
    const req=httpRequest({hostname:'127.0.0.1',port,path,method,headers:{host:gateHost,...headers}},res=>{
      const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks).toString()}))
    });req.setTimeout(15000,()=>req.destroy(Error('fixture request timed out')));req.on('error',reject);if(body)req.write(body);req.end()
  })
}
function decorated(response) {
  assert.equal(response.headers['x-robots-tag'],'noindex, nofollow')
  assert.equal(response.headers['cache-control'],'private, no-store, max-age=0')
  assert.equal(response.headers['cdn-cache-control'],'no-store')
  assert.match(response.headers.vary,/cookie/i)
}
function record(name){results.push(name);console.log('PASS '+name)}
async function loginForm() {
  const page=await send('/systems/manual-ro-vortex?theme=light',{headers:{accept:'text/html'}})
  assert.equal(page.status,401);decorated(page)
  const token=/name="csrf" value="([^"]+)"/.exec(page.body)[1]
  return {token,cookie:csrfCookie+'='+token}
}
function post(form,values={},headers={}) {
  return send('/_staging-gate/login',{method:'POST',headers:{origin:gateOrigin,cookie:form.cookie,'content-type':'application/x-www-form-urlencoded',...headers},body:new URLSearchParams({csrf:form.token,password,next:'/systems/manual-ro-vortex?theme=light',...values}).toString()})
}
try {
  await start({STAGING_GATE_ENABLED:'1'})
  const chunks=readdirSync('.next/static/chunks').filter(name=>name.endsWith('.js'))
  assert.ok(chunks.length)
  const paths=['/sw.js','/manifest.webmanifest','/icons/pwa-192.png','/apple-touch-icon.png','/','/systems/manual-ro-vortex','/admin','/api/users','/admin/api/users','/api/graphql','/api/health','/api/health/deep','/media/private.mp4','/images/systems/manual-ro-vortex-hero-v3.jpg','/courses/masa-banishima/fonts/journey-sans.woff2','/_next/static/chunks/'+chunks[0],'/_next/image?url=%2Fimages%2Fsystems%2Fmanual-ro-vortex-hero-v3.jpg&w=640&q=75','/_next/data/fixture/index.json','/robots.txt','/sitemap.xml','/healthz/','/healthz/deep','/healt%68z','/favicon.ico/x','/%2e/healthz','/x/%2e%2e/healthz','/x/.%2E/healthz','/%2e/favicon.ico','/./healthz','/x/../healthz']
  for(const path of paths)for(const method of ['GET','HEAD','POST','OPTIONS','PUT','DELETE']) {
    const response=await send(path,{method});assert.equal(response.status,401,path+' '+method);decorated(response);assert.equal(response.body,'')
  }
  record('unauthenticated route, API, asset and method matrix')
  for(const path of ['/healthz','/healthz?query=ignored'])for(const method of ['GET','HEAD']) {
    const response=await send(path,{method});assert.equal(response.status,200);assert.equal(response.body,method==='HEAD'?'':'ok');decorated(response)
  }
  const icon=await send('/favicon.ico');assert.equal(icon.status,204);assert.equal(icon.body,'');assert.equal(icon.headers['set-cookie'],undefined);decorated(icon)
  record('precise health and favicon')
  for(const headers of [{rsc:'1'},{'next-router-prefetch':'1'}]) {
    const response=await send('/',{headers:{accept:'text/html',...headers}});assert.equal(response.status,401);assert.equal(response.body,'');decorated(response)
  }
  const form=await loginForm()
  const errorCases=[
    [403,await post(form,{}, {origin:'https://evil.invalid'})],
    [403,await post(form,{}, {cookie:''})],
    [415,await post(form,{}, {'content-type':'application/json'})],
    [413,await send('/_staging-gate/login',{method:'POST',headers:{origin:gateOrigin,'content-type':'application/x-www-form-urlencoded'},body:'x'.repeat(4097)})],
    [405,await send('/_staging-gate/login',{method:'OPTIONS'})],
    [421,await send('/',{headers:{host:'other.invalid'}})],
  ]
  for(const [status,response]of errorCases){assert.equal(response.status,status);decorated(response)}
  record('CSRF, origin, methods, body bounds and Host rejection')
  const wrong=await post(form,{password:'wrong'});assert.equal(wrong.status,401);assert.match(wrong.body,/role="alert"/);assert.ok(!wrong.body.includes('value="wrong"'));decorated(wrong)
  const success=await post(form);assert.equal(success.status,303);assert.equal(success.headers.location,'/systems/manual-ro-vortex?theme=light');decorated(success)
  const auth=success.headers['set-cookie'].find(value=>value.startsWith(sessionCookie+'=')).split(';')[0]
  assert.match(success.headers['set-cookie'].join(';'),/HttpOnly; Secure; SameSite=Lax/)
  for(const path of ['/images/systems/manual-ro-vortex-hero-v3.jpg','/_next/static/chunks/'+chunks[0]]) {
    const response=await send(path,{headers:{cookie:auth}});assert.equal(response.status,200,path);decorated(response);assert.ok(response.body.length>100);assert.equal(response.headers['set-cookie'],undefined)
    const repeat=await send(path);assert.equal(repeat.status,401);assert.equal(repeat.body,'')
  }
  for(const path of ['/sw.js','/sw.js?build=2','/manifest.webmanifest','/icons/pwa-192.png','/apple-touch-icon.png']) {
    const response=await send(path,{headers:{cookie:auth}});assert.equal(response.status,200,path)
    if(path.startsWith('/sw.js')) {
      assert.equal(response.headers['cache-control'],'no-cache, no-store, must-revalidate')
      assert.match(response.headers['content-type'],/(application|text)\/javascript/)
      assert.equal(response.headers['x-content-type-options'],'nosniff')
      assert.equal(response.headers['cdn-cache-control'],'no-store');assert.equal(response.headers['surrogate-control'],'no-store');assert.match(response.headers.vary,/cookie/i)
    } else decorated(response)
    assert.equal((await send(path)).status,401,'PWA assets remain gated')
  }
  record('authenticated PWA asset wire headers and rejection preservation')
  record('session cookie unlocks real immutable public/Next assets without shared-cache leakage')
  for(const next of ['//evil.invalid','/%252f%252fevil.invalid','/_staging-gate/login']) {
    const response=await post(form,{next});assert.equal(response.status,303);assert.equal(response.headers.location,'/');decorated(response)
  }
  const limit=await post(form);assert.equal(limit.status,429);assert.ok(Number(limit.headers['retry-after'])>0);decorated(limit)
  record('open redirect rejection and shared rate limit')
  await stop();await start({STAGING_GATE_ENABLED:'1',STAGING_GATE_PASSWORD_HASH:'malformed'})
  for(const path of ['/','/systems/manual-ro-vortex','/_next/static/chunks/'+chunks[0]]) {
    const response=await send(path);assert.equal(response.status,503);decorated(response)
  }
  assert.equal((await send('/healthz')).body,'ok');record('misconfiguration fails closed, health remains green')
  await stop();await start({STAGING_GATE_ENABLED:undefined,STAGING_GATE_PASSWORD_HASH:'malformed'})
  const ungated=await send('/images/systems/manual-ro-vortex-hero-v3.jpg');assert.equal(ungated.status,200);assert.match(ungated.headers['cache-control'],/public/);assert.equal(ungated.headers['set-cookie'],undefined)
  record('target staging unset-env pass-through')
  await stop()
  const production={APP_ENV:'production',SERVER_URL:'https://gameofcreation.tech',R2_ACCOUNT_ID:'0'.repeat(32),R2_BUCKET:'synthetic-fixture',R2_ACCESS_KEY_ID:'fixture',R2_SECRET_ACCESS_KEY:'fixture',STAGING_GATE_ENABLED:undefined}
  await start(production)
  const baseline=[]
  for(const path of ['/images/systems/manual-ro-vortex-hero-v3.jpg','/favicon.ico','/healthz','/learn/preview'])baseline.push(await send(path))
  await stop();await start({...production,STAGING_GATE_ENABLED:'1',STAGING_GATE_PASSWORD_HASH:'malformed',STAGING_GATE_COOKIE_SECRET:'bad'})
  for(const [i,path]of ['/images/systems/manual-ro-vortex-hero-v3.jpg','/favicon.ico','/healthz','/learn/preview'].entries()) {
    const response=await send(path);assert.equal(response.status,baseline[i].status);assert.equal(response.body,baseline[i].body)
    for(const key of ['location','cache-control','set-cookie','x-robots-tag'])assert.deepEqual(response.headers[key],baseline[i].headers[key])
  }
  record('production identical with flag absent or accidentally set, including malformed secrets')
} finally {
  await stop()
  assert.ok(!output.includes(password),'fixture password must never be logged')
  if(process.env.GATE_TEST_REPORT)writeFileSync(process.env.GATE_TEST_REPORT,JSON.stringify({results},null,2))
}
