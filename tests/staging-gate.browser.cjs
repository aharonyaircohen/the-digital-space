/* eslint-disable @typescript-eslint/no-require-imports -- Standalone CommonJS Playwright QA runner, matching ops/qa conventions. */
'use strict'
// Actual production Next with a synthetic staging identity and HTTPS browser
// origin. Playwright maps only that origin to the owned loopback transport.
const assert = require('node:assert/strict')
const {spawn, execFileSync} = require('node:child_process')
const http = require('node:http')
const https = require('node:https')
const os = require('node:os')
const {randomBytes, scryptSync} = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const {chromium} = require('playwright')
const {chromiumLaunchOptions} = require('../ops/qa/browser-launch.cjs')
const {captureMaskedScreenshot} = require('../ops/qa/visual-baseline-masking.cjs')
const host = 'course-hub-private-preview.onrender.com'
const origin = 'https://' + host
const port = Number(process.env.GATE_BROWSER_PORT || 8893)
const root = path.resolve(__dirname, '..')
const artifactDir = path.resolve(process.env.GATE_BROWSER_ARTIFACTS || path.join(root, '.gate-browser-artifacts'))
const password = 'synthetic-preview-fixture'
const salt = randomBytes(16)
const env = {...process.env,NODE_ENV:'production',APP_ENV:'staging',RENDER:'true',RENDER_SERVICE_ID:'srv-dc3hk5gu01pc73emb7n0',RENDER_EXTERNAL_HOSTNAME:host,
  SERVER_URL:origin,DATABASE_URL:process.env.GATE_FIXTURE_DATABASE_URL || 'postgres://fixture:fixture@dpg-gatefixture-a:55991/public_social_fixture',
  PAYLOAD_SECRET:randomBytes(32).toString('hex'),PAYLOAD_MEDIA_DIR:'/tmp/gate-synthetic-media',EMAIL_SENDING_ENABLED:'false',EMAIL_PROVIDER:'log',REGISTRATION_OPEN:'false',GROW_ENABLED:'false',NEXT_TELEMETRY_DISABLED:'1',
  STAGING_GATE_ENABLED:'1',STAGING_GATE_PASSWORD_HASH:'scrypt$16384$8$1$'+salt.toString('hex')+'$'+scryptSync(password,salt,32).toString('hex'),STAGING_GATE_COOKIE_SECRET:randomBytes(32).toString('hex'),
  NODE_OPTIONS:'--require='+path.join(root,'tests/helpers/gate-loopback.cjs')}
const tlsPort=port+1
let transport
const rows=[]
let output=''
let app=spawn(process.execPath,['staging/start-server.mjs','--hostname','127.0.0.1','--port',String(port)],{cwd:root,env,stdio:['ignore','pipe','pipe']})
app.stdout.on('data',data=>{output+=data});app.stderr.on('data',data=>{output+=data})
function headers(response) {
  assert.equal(response.headers()['x-robots-tag'],'noindex, nofollow')
  assert.equal(response.headers()['cache-control'],'private, no-store, max-age=0')
}
async function main() {
  fs.mkdirSync(artifactDir,{recursive:true})
  let ready=false
  for(let i=0;i<100;i++) {
    if(app.exitCode!==null)throw Error('fixture server exited')
    try {const response=await fetch('http://127.0.0.1:'+port+'/healthz');if(response.status===200){ready=true;break}}catch{}
    await new Promise(resolve=>setTimeout(resolve,100))
  }
  assert.ok(ready,'fixture ready')
  const certificateDir=fs.mkdtempSync(path.join(process.env.TMPDIR||os.tmpdir(),'gate-tls-'))
  const keyFile=path.join(certificateDir,'key.pem'),certFile=path.join(certificateDir,'cert.pem')
  execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN='+host,'-addext','subjectAltName=DNS:'+host+',DNS:gameofcreation.tech','-keyout',keyFile,'-out',certFile],{stdio:'ignore',timeout:15000})
  transport=https.createServer({key:fs.readFileSync(keyFile),cert:fs.readFileSync(certFile)},(incoming,outgoing)=>{
    const upstream=http.request({hostname:'127.0.0.1',port,path:incoming.url,method:incoming.method,headers:incoming.headers},response=>{outgoing.writeHead(response.statusCode,response.headers);response.pipe(outgoing)})
    upstream.on('error',()=>{outgoing.writeHead(502);outgoing.end()});incoming.pipe(upstream)
  })
  await new Promise(resolve=>transport.listen(tlsPort,'127.0.0.1',resolve))
  const launch=chromiumLaunchOptions()
  launch.args.push('--ignore-certificate-errors','--no-proxy-server',`--host-resolver-rules=MAP ${host} 127.0.0.1:${tlsPort}, MAP gameofcreation.tech 127.0.0.1:${tlsPort}, MAP * ~NOTFOUND`)
  const browser=await chromium.launch(launch)
  try {
    for(const width of [390,1280])for(const theme of ['light','dark']) {
      const context=await browser.newContext({viewport:{width,height:width===390?844:900},colorScheme:theme,serviceWorkers:'allow',ignoreHTTPSErrors:true})
      try {
        await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort())
        const page=await context.newPage()
        const failedAssets=[]
        page.on('response',response=>{if(['image','font','stylesheet','script'].includes(response.request().resourceType())&&response.status()>=400)failedAssets.push({status:response.status(),path:new URL(response.url()).pathname,referer:response.request().headers().referer,width,theme})})
        const errors=[];page.on('pageerror',error=>errors.push(error.message))
        const target='/systems/manual-ro-vortex?theme='+theme
        const blocked=await page.goto(origin+target,{waitUntil:'networkidle'});assert.equal(blocked.status(),401);headers(blocked)
        assert.equal(await page.locator('html').getAttribute('dir'),'rtl')
        assert.equal(await page.locator('html').getAttribute('lang'),'he')
        assert.equal(await page.locator('h1').innerText(),'כניסה')
        assert.equal(await page.locator('link[rel=manifest],link[rel=apple-touch-icon]').count(),0)
        assert.deepEqual(await page.evaluate(()=>navigator.serviceWorker.getRegistrations().then(rows=>rows.map(row=>row.scope))),[])
        assert.equal(await page.locator('input[name=password]').getAttribute('type'),'password')
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
        const geometry=await page.locator('input[name=password],button').evaluateAll(nodes=>nodes.map(node=>({height:node.getBoundingClientRect().height,font:parseFloat(getComputedStyle(node).fontSize)})))
        assert.ok(geometry.every(item=>item.height>=44&&item.font>=16))
        assert.equal(await page.locator('input[name=password]').getAttribute('autofocus'),null)
        await page.keyboard.press('Tab');assert.equal(await page.locator('input[name=password]').evaluate(node=>node===document.activeElement),true)
        const shot=await captureMaskedScreenshot(page,{fullPage:true})
        fs.writeFileSync(path.join(artifactDir,`gate-${width}-${theme}.png`),shot.bytes)
        if(width===390&&theme==='light') {
          await page.locator('input[name=password]').fill('wrong')
          const failed=page.waitForNavigation();await page.keyboard.press('Enter');assert.equal((await failed).status(),401)
          assert.equal(await page.locator('[role=alert]').count(),1)
          assert.equal(await page.locator('input[name=password]').inputValue(),'')
        }
        const maliciousNext=width===390&&theme==='dark'
        if(maliciousNext)await page.locator('input[name=next]').evaluate(node=>{node.value='//evil.invalid/escape'})
        await page.locator('input[name=password]').fill(password)
        await Promise.all([page.waitForURL(origin+(maliciousNext?'/':target)),page.locator('button').click()])
        if(maliciousNext)await page.goto(origin+target,{waitUntil:'networkidle'})
        await page.waitForLoadState('networkidle')
        assert.equal(new URL(page.url()).origin,origin)
        assert.equal(await page.locator('form[action="/_staging-gate/login"]').count(),0)
        const authenticated=await page.reload({waitUntil:'networkidle'});assert.equal(authenticated.status(),200);headers(authenticated)
        await page.waitForFunction(()=>navigator.serviceWorker.controller,{},{timeout:10000})
        assert.deepEqual(await page.evaluate(()=>caches.keys()),[])
        const cookies=await context.cookies(origin)
        const session=cookies.find(cookie=>cookie.name==='__Host-staging-gate')
        assert.ok(session&&session.httpOnly&&session.secure&&session.sameSite==='Lax'&&session.path==='/')
        assert.ok(!cookies.some(cookie=>cookie.name==='__Host-staging-gate-csrf'))
        const other=await context.newPage();const same=await other.goto(origin+target,{waitUntil:'networkidle'});assert.equal(same.status(),200);headers(same);await other.close()
        const asset=await page.evaluate(async()=>{const r=await fetch('/images/systems/manual-ro-vortex-hero-v3.jpg');return {status:r.status,robots:r.headers.get('x-robots-tag'),cache:r.headers.get('cache-control')}})
        assert.deepEqual(asset,{status:200,robots:'noindex, nofollow',cache:'private, no-store, max-age=0'})
        await context.clearCookies()
        const relocked=await page.reload({waitUntil:'networkidle'});assert.equal(relocked.status(),401);headers(relocked)
        const {gateCredentials}=await import('../staging/gate/config.ts')
        const {issueToken}=await import('../staging/gate/security.ts')
        const expired=await issueToken(gateCredentials(env),'preview-access',Math.floor(Date.now()/1000)-43201)
        await context.addCookies([{...session,value:expired,expires:Math.floor(Date.now()/1000)+3600}])
        assert.equal((await page.reload({waitUntil:'networkidle'})).status(),401)
        assert.deepEqual(await page.evaluate(()=>caches.keys()),[])
        assert.equal(await page.locator('link[rel=manifest],link[rel=apple-touch-icon]').count(),0)
        await context.setOffline(true)
        assert.equal(await page.goto(origin+'/learn?gate-offline=1').catch(()=>null),null,'expired gate cannot be replayed offline')
        await context.setOffline(false)
        assert.deepEqual(errors,[])
        assert.deepEqual(failedAssets,[])
        rows.push({width,theme,blocked:401,authenticated:200,session:true,refresh:true,newTab:true,clearedSessionBlocks:true,expiredSessionBlocks:true,pwaNetworkOnly:true,expiredGateOfflineDenied:true,maliciousNext,assets:true,geometry,masking:shot.masking})
      } finally {await context.close()}
    }
    const stopped=new Promise(resolve=>app.once('exit',resolve));app.kill('SIGTERM');await stopped
    const productionEnv={...env,APP_ENV:'production',SERVER_URL:'https://gameofcreation.tech',R2_ACCOUNT_ID:'0'.repeat(32),R2_BUCKET:'synthetic-fixture',R2_ACCESS_KEY_ID:'fixture',R2_SECRET_ACCESS_KEY:'fixture'}
    delete productionEnv.STAGING_GATE_ENABLED;delete productionEnv.STAGING_GATE_PASSWORD_HASH;delete productionEnv.STAGING_GATE_COOKIE_SECRET
    app=spawn(process.execPath,['staging/start-server.mjs','--hostname','127.0.0.1','--port',String(port)],{cwd:root,env:productionEnv,stdio:['ignore','pipe','pipe']})
    app.stdout.on('data',data=>{output+=data});app.stderr.on('data',data=>{output+=data})
    let productionReady=false
    for(let i=0;i<100;i++){if(app.exitCode!==null)throw Error('production fixture exited');try{await fetch('http://127.0.0.1:'+port+'/healthz');productionReady=true;break}catch{}await new Promise(resolve=>setTimeout(resolve,100))}
    assert.ok(productionReady)
    const production=await browser.newContext({viewport:{width:390,height:844},ignoreHTTPSErrors:true,serviceWorkers:'block'})
    try {
      await production.route('**/*',route=>new URL(route.request().url()).origin==='https://gameofcreation.tech'?route.continue():route.abort())
      const page=await production.newPage()
      for(const path of ['/','/systems/manual-ro-vortex']) {
        const response=await page.goto('https://gameofcreation.tech'+path,{waitUntil:'networkidle'});assert.equal(response.status(),200)
        assert.equal(await page.locator('form[action="/_staging-gate/login"]').count(),0)
        assert.ok(!(await production.cookies()).some(cookie=>cookie.name.startsWith('__Host-staging-gate')))
      }
      rows.push({mode:'production-unset',publicHome:200,publicSystem:200,gateCookies:false})
    } finally {await production.close()}
  } finally {await browser.close()}
  assert.ok(!output.includes(password),'fixture password must never appear in server logs')
  fs.writeFileSync(path.join(artifactDir,'assertions.json'),JSON.stringify({mode:'owned-production-next-with-loopback-tls-and-dns-mapping',rows},null,2))
  console.log('PASS staging gate browser matrix: 390/1280, light/dark, RTL, password flow, session, assets, refresh and new tab')
}
main().catch(error=>{console.error(error);if(process.env.GATE_BROWSER_DIAGNOSTICS==='1')console.error(output);process.exitCode=1}).finally(async()=>{
  if(transport){transport.closeAllConnections();await new Promise(resolve=>transport.close(resolve))}
  const stopped=new Promise(resolve=>app.once('exit',resolve));if(app.exitCode===null){app.kill('SIGTERM');await stopped}
})
