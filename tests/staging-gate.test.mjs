import assert from 'node:assert/strict'
import {scryptSync, randomBytes} from 'node:crypto'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {NextRequest} from 'next/server.js'
import {SignJWT, decodeJwt} from 'jose'
import {gateCredentials, gateIntent, gateHost, gateOrigin, sessionCookie, csrfCookie} from '../staging/gate/config.ts'
import {ambiguousRawPath, GateLimiter, issueToken, safeNext, trustedPost, validToken, verifyPassword} from '../staging/gate/security.ts'
import {cookie, escapeHTML, finalizeActiveGateResponse, gateDocument} from '../staging/gate/response.ts'
import {withStagingGate} from '../staging/gate/handler.ts'

const password = 'Synthetic-gate-password-עברית'
const salt = randomBytes(16)
const hash = 'scrypt$16384$8$1$' + salt.toString('hex') + '$' + scryptSync(password, salt, 32).toString('hex')
const env = {APP_ENV: 'staging', RENDER: 'true', RENDER_SERVICE_ID: 'srv-dc3hk5gu01pc73emb7n0', RENDER_EXTERNAL_HOSTNAME: gateHost,
  STAGING_GATE_ENABLED: '1', STAGING_GATE_PASSWORD_HASH: hash, STAGING_GATE_COOKIE_SECRET: randomBytes(32).toString('hex')}
const credentials = gateCredentials(env)

function request(path, options = {}) {
  return new NextRequest(gateOrigin + path, {...options, headers: {host: gateHost, ...options.headers}})
}
function checkHeaders(response) {
  assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow')
  assert.equal(response.headers.get('cache-control'), 'private, no-store, max-age=0')
  assert.equal(response.headers.get('cdn-cache-control'), 'no-store')
  assert.match(response.headers.get('vary'), /Cookie/i)
}

test('exact intent only on the fixed staging deployment; malformed secrets ignored when inactive', () => {
  assert.equal(gateIntent(env), true)
  for (const value of [undefined, '', '0', 'true', ' 1', '1\n', '01']) assert.equal(gateIntent({...env, STAGING_GATE_ENABLED: value}), false)
  for (const override of [{APP_ENV: 'production'}, {APP_ENV: 'local'}, {RENDER: 'false'}, {RENDER_SERVICE_ID: 'other'}, {RENDER_EXTERNAL_HOSTNAME: 'other.invalid'}]) {
    assert.equal(gateIntent({...env, ...override, STAGING_GATE_PASSWORD_HASH: 'bad'}), false)
  }
  assert.equal(gateIntent({}), false)
  for (const value of ['', hash + '\n', hash + ' ', hash.toUpperCase(), hash.replace('16384', '32768'), hash.replace('$8$', '$9$')]) assert.equal(gateCredentials({...env, STAGING_GATE_PASSWORD_HASH: value}), null)
  for (const value of ['', 'a'.repeat(63), 'a'.repeat(64) + '\n', 'G'.repeat(64)]) assert.equal(gateCredentials({...env, STAGING_GATE_COOKIE_SECRET: value}), null)
})

test('configured asynchronous scrypt verifies exact UTF-8 bytes with no normalization', async () => {
  assert.equal(await verifyPassword(password, credentials), true)
  for (const value of ['wrong', '', password + ' ', ' ' + password, 'x'.repeat(1025), 'א'.repeat(513)]) assert.equal(await verifyPassword(value, credentials), false)
  const unicodeSalt = randomBytes(16)
  const unicode = gateCredentials({...env, STAGING_GATE_PASSWORD_HASH: 'scrypt$16384$8$1$'+unicodeSalt.toString('hex')+'$'+scryptSync('é', unicodeSalt, 32).toString('hex')})
  assert.equal(await verifyPassword('e\u0301', unicode), false)
})

test('signed session and CSRF purpose, lifetime, algorithm, expiry and rotation are strict', async () => {
  const now = 1800000000
  const token = await issueToken(credentials, 'preview-access', now)
  assert.equal(await validToken(token, credentials, 'preview-access', now), true)
  assert.equal(await validToken(token, credentials, 'preview-access', now + 43200), false)
  assert.equal(await validToken(token, credentials, 'preview-access', now - 1), false)
  assert.equal(await validToken(token, credentials, 'preview-csrf', now), false)
  assert.equal(await validToken(token + 'x', credentials, 'preview-access', now), false)
  assert.equal(await validToken('x'.repeat(2049), credentials, 'preview-access', now), false)
  assert.equal(await validToken(token, {...credentials, hash: hash + 'rotated'}, 'preview-access', now), false)
  assert.equal(await validToken(token, {...credentials, key: randomBytes(32)}, 'preview-access', now), false)
  const claims = decodeJwt(token)
  assert.equal(claims.purpose, 'preview-access')
  assert.equal(claims.exp - claims.iat, 43200)
  assert.ok(!JSON.stringify(claims).includes(password) && !JSON.stringify(claims).includes(hash))
  for (const override of [{purpose:'other'}, {iat:now+1}, {exp:now+43201}, {jti:undefined}, {version:'wrong'}, {aud:'other'}, {iss:'https://other.invalid'}]) {
    const forged = await new SignJWT({...claims,...override}).setProtectedHeader({alg:'HS256',typ:'JWT'}).sign(credentials.key)
    assert.equal(await validToken(forged, credentials, 'preview-access', now), false)
  }
  const otherAlgorithm = await new SignJWT(claims).setProtectedHeader({alg:'HS384',typ:'JWT'}).sign(credentials.key)
  assert.equal(await validToken(otherAlgorithm, credentials, 'preview-access', now), false)
  const csrf = await issueToken(credentials,'preview-csrf',now)
  assert.equal(await validToken(csrf,credentials,'preview-csrf',now+599),true)
  assert.equal(await validToken(csrf,credentials,'preview-csrf',now+600),false)
})

test('redirect validation rejects external, encoded, nested, control and gate-loop targets', () => {
  for (const value of [null, '', 'https://evil.invalid', '//evil.invalid', '/\\evil', '/%2f%2fevil', '/%5cevil', '/%0d%0aLocation:evil', '/%25252fevil', '/%255cevil', '/%2500', '/%', '/%zz', '/_staging-gate/login', '/x/../_staging-gate/login', '/%5fstaging-gate/login', '/'+'x'.repeat(2048), '/\u0000']) assert.equal(safeNext(value), '/', String(value))
  for (const value of ['/systems/manual-ro-vortex?theme=light#parts', '/articles?x=1&y=2', '/articles/%D7%90', '/valid%20path']) assert.equal(safeNext(value), value)
})

test('limiter consumes successes, expires buckets, bounds keys and concurrency without eviction', () => {
  let now = 0
  const limiter = new GateLimiter(() => now, 2)
  for (let i=0;i<5;i++) { assert.equal(limiter.attempt('one'),0);limiter.release() }
  assert.equal(limiter.attempt('one'),900)
  assert.equal(limiter.attempt('two'),0);limiter.release()
  assert.equal(limiter.attempt('three'),900)
  now=899999; assert.equal(limiter.attempt('one'),1)
  now=900000; assert.equal(limiter.attempt('three'),0);limiter.release()
  const concurrent = new GateLimiter()
  for(let i=0;i<4;i++)assert.equal(concurrent.attempt(String(i)),0)
  assert.equal(concurrent.attempt('extra'),900)
  concurrent.release();assert.equal(concurrent.attempt('extra'),0)
})

test('Origin is exact and cross-site metadata is rejected', () => {
  assert.equal(trustedPost(new Headers({origin:gateOrigin})),true)
  for(const origin of ['', 'null', gateOrigin+'/', gateOrigin+':443', 'https://user@'+gateHost, gateOrigin+', '+gateOrigin, 'https://other.invalid']) assert.equal(trustedPost(new Headers({origin})),false)
  assert.equal(trustedPost(new Headers({origin:gateOrigin,'sec-fetch-site':'cross-site'})),false)
})

test('HTML is self contained, escaped, RTL, no autofocus and cookie attributes are exact', async () => {
  assert.equal(escapeHTML('<&"\''),'&lt;&amp;&quot;&#39;')
  const response = gateDocument('test-token', '/?x="<script>',401,true)
  const html = await response.text()
  assert.match(html,/lang="he" dir="rtl"/)
  assert.match(html,/role="alert"/)
  assert.match(html,/type="password" autocomplete="current-password"/)
  assert.doesNotMatch(html,/<script|autofocus|@font-face|url\(/i)
  assert.match(html,/&quot;&lt;script&gt;/)
  const nonce = /nonce="([^"]+)"/.exec(html)[1]
  assert.ok(response.headers.get('content-security-policy').includes("style-src 'nonce-"+nonce+"'"))
  assert.equal(cookie(sessionCookie,'test',43200),`${sessionCookie}=test; Path=/; Max-Age=43200; HttpOnly; Secure; SameSite=Lax`)
  assert.equal(await gateDocument('test','/',401,false,true).text(),'')
  const decorated = finalizeActiveGateResponse(new Response(null,{headers:{vary:'RSC, Next-Router-State-Tree','x-robots-tag':'index'}}))
  checkHeaders(decorated);assert.match(decorated.headers.get('vary'),/RSC, Next-Router-State-Tree/)
  const redirect = finalizeActiveGateResponse(Response.redirect(gateOrigin + '/systems', 308))
  checkHeaders(redirect);assert.equal(redirect.status,308)
})

test('global boundary, minimal exemptions, CSRF, bounded forms, login and auth cookie flow', async () => {
  const previous = {...process.env};Object.assign(process.env,env)
  let calls=0
  const application=async()=>{calls++;return new Response('PROTECTED',{headers:{vary:'RSC'}})}
  const limiter=new GateLimiter()
  const run=req=>withStagingGate(req,application,limiter)
  try {
    const paths=['/','/systems/manual-ro-vortex','/admin','/admin/api/users','/api/users','/api/graphql','/api/health','/api/health/deep','/media/private.mp4','/images/systems/manual-ro-vortex-hero-v3.jpg','/_next/static/chunk.js','/_next/image?url=x','/_next/data/build/index.json','/robots.txt','/sitemap.xml','/healthz/','/healthz/deep','/healthz-lookalike','/healt%68z','/favicon.ico/x']
    for(const path of paths)for(const method of ['GET','HEAD','POST','OPTIONS','PUT','DELETE']) {
      const response=await run(request(path,{method}));assert.equal(response.status,401,path+' '+method);checkHeaders(response);assert.equal(await response.text(),'')
    }
    assert.equal(calls,0)
    for(const method of ['GET','HEAD']) {
      const health=await run(request('/healthz?x=1',{method,headers:{host:'other.invalid'}}));assert.equal(health.status,200);assert.equal(await health.text(),method==='HEAD'?'':'ok');checkHeaders(health)
      const favicon=await run(request('/favicon.ico',{method}));assert.equal(favicon.status,204);assert.equal(await favicon.text(),'');assert.equal(favicon.headers.get('set-cookie'),null);checkHeaders(favicon)
    }
    assert.equal((await run(request('/',{headers:{host:'evil.invalid'}}))).status,421)
    process.env.STAGING_GATE_PASSWORD_HASH='bad'
    assert.equal((await run(request('/'))).status,503)
    assert.equal((await run(request('/healthz'))).status,200)
    process.env.STAGING_GATE_PASSWORD_HASH=hash
    assert.equal((await run(request('/_staging-gate/login',{method:'PUT'}))).status,405)
    const first=await run(request('/systems/manual-ro-vortex?x=1',{headers:{accept:'text/html'}}))
    assert.equal(first.status,401);checkHeaders(first)
    const html=await first.text();assert.ok(!html.includes('PROTECTED'))
    const token=/name="csrf" value="([^"]+)"/.exec(html)[1]
    const headers={origin:gateOrigin,'content-type':'application/x-www-form-urlencoded',cookie:csrfCookie+'='+token}
    const post=(body,extra={})=>run(request('/_staging-gate/login',{method:'POST',headers:{...headers,...extra},body}))
    const body=new URLSearchParams({csrf:token,password,next:'/systems/manual-ro-vortex?x=1'})
    assert.equal((await post(body,{origin:'https://other.invalid'})).status,403)
    assert.equal((await post(body,{cookie:''})).status,403)
    assert.equal((await post(body,{'content-type':'application/json'})).status,415)
    assert.equal((await post('x'.repeat(4097))).status,413)
    assert.equal((await post(body.toString()+'&password=duplicate')).status,400)
    assert.equal((await post(new URLSearchParams({csrf:token,password:'wrong'}))).status,401)
    const success=await post(body);assert.equal(success.status,303);checkHeaders(success)
    assert.equal(success.headers.get('location'),'/systems/manual-ro-vortex?x=1')
    const cookies=success.headers.getSetCookie();assert.equal(cookies.length,2)
    assert.match(cookies[0],/Max-Age=43200; HttpOnly; Secure; SameSite=Lax/)
    assert.match(cookies[1],/Max-Age=0/)
    const auth=cookies[0].split(';')[0]
    const content=await run(request('/systems/manual-ro-vortex',{headers:{cookie:auth}}));assert.equal(await content.text(),'PROTECTED');checkHeaders(content);assert.equal(content.headers.get('set-cookie'),null);assert.match(content.headers.get('vary'),/RSC/)
    assert.equal(calls,1)
    const redirect=await post(new URLSearchParams({csrf:token,password,next:'//evil.invalid'}));assert.equal(redirect.headers.get('location'),'/')
    for(let i=0;i<2;i++)assert.equal((await post(body)).status,303)
    const limited=await post(body);assert.equal(limited.status,429);assert.ok(Number(limited.headers.get('retry-after'))>0);checkHeaders(limited)
    for(const extra of [{rsc:'1'},{'next-router-prefetch':'1'}])assert.equal(await (await run(request('/',{headers:{accept:'text/html',...extra}}))).text(),'')
  } finally {
    for(const key of Object.keys(env)) {if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key]}
  }
})

test('proxy regression: no matcher exclusions and gate precedes redirects/static bypass', () => {
  const source=readFileSync(new URL('../proxy.ts',import.meta.url),'utf8')
  assert.match(source,/matcher: \['\/:path\*'\]/)
  assert.ok(source.indexOf('if (!gateIntent())') < source.indexOf('const redirect = canonicalRedirect'))
  assert.match(source,/withStagingGate\(request, \(\) => applicationProxy\(request\)\)/)
})

test('raw path ambiguity is rejected before normalized health/favicon exemption', () => {
  for(const path of ['/./healthz','/x/../healthz','/%2e/healthz','/x/%2e%2e/healthz','/x/.%2E/healthz','/%2e/favicon.ico','/%5chealthz','/%2fhealthz']) assert.equal(ambiguousRawPath(path),true,path)
  for(const path of ['/healthz','/favicon.ico','/images/a.b.jpg'])assert.equal(ambiguousRawPath(path),false,path)
})


test('Grow/Make callback exemption is canonical POST only and keeps provider authentication', async () => {
  const previous = {...process.env}; Object.assign(process.env,env)
  const path = '/api/webhooks/grow-make/' + 'a'.repeat(64)
  let calls = 0
  const application = async () => {calls++; return new Response(null,{status:404})}
  try {
    const response = await withStagingGate(request(path,{method:'POST'}),application)
    assert.equal(response.status,404); assert.equal(calls,1); checkHeaders(response)
    for (const method of ['GET','HEAD','OPTIONS','PUT','PATCH','DELETE']) {
      assert.equal((await withStagingGate(request(path,{method}),application)).status,401)
    }
    for (const other of [path+'/',path+'/extra',path.slice(0,-1),path+'a',path.replace('grow-make','grow'),path.replace('aaaa','AAAA'),path.replace('aaaa','%61aaa')]) {
      assert.equal((await withStagingGate(request(other,{method:'POST'}),application,undefined,other)).status,401,other)
    }
    assert.equal((await withStagingGate(request(path,{method:'POST',headers:{host:'other.invalid'}}),application)).status,421)
    assert.equal((await withStagingGate(request(path,{method:'POST'}),application,undefined,path+'/../'+ 'a'.repeat(64))).status,401)
    assert.equal(calls,1)
  } finally {for(const key of Object.keys(process.env))if(!(key in previous))delete process.env[key];Object.assign(process.env,previous)}
})
