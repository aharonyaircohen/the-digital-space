'use strict'
const {test, expect} = require('playwright/test')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const {startFixture} = require('./pwa-fixture.cjs')
const {prepareInstallPrompt} = require('./pwa-readiness.cjs')
const label = 'התקנת האפליקציה'
const hint = 'ב-Safari: שיתוף ← הוספה למסך הבית'
const ios = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'
let fixture

test.beforeAll(async()=>{fixture=await startFixture(Number(process.env.PWA_FIXTURE_PORT || 3424))})
test.afterAll(async()=>{await fixture?.close()})
async function settled(page) {await page.locator('[data-site-footer]').waitFor();await page.evaluate(()=>document.fonts.ready);await page.waitForFunction(()=>navigator.serviceWorker.controller)}
async function emit(page) {await page.evaluate(()=>{
  const event=new Event('beforeinstallprompt',{cancelable:true})
  event.prompt=async()=>{window.__pwaPromptCount=(window.__pwaPromptCount||0)+1}
  event.userChoice=Promise.resolve({outcome:'dismissed'})
  window.dispatchEvent(event)
})}
// Worker control and footer markup do not imply Chromium has completed its
// per-document installability check. Apply the same event budget after reloads.
async function expectInstallPrompt(page) {
  await expect.poll(()=>page.evaluate(()=>window.__realInstallEvent),{timeout:20000}).toBe(true)
  await expect(page.getByRole('button',{name:label,exact:true})).toBeVisible()
}
async function assertNoOverflow(page) {expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)}
async function shot(page,name) {
  if(!process.env.PWA_SHOTS)return
  fs.mkdirSync(process.env.PWA_SHOTS,{recursive:true})
  await page.screenshot({path:path.join(process.env.PWA_SHOTS,name+'.png')})
}
async function localOnly(context) {
  await context.route('**/*',route=>{
    const url=new URL(route.request().url())
    return ['127.0.0.1','localhost'].includes(url.hostname) || ['data:','blob:'].includes(url.protocol) ? route.continue() : route.abort()
  })
}

test('synthetic Chromium deferred prompt: click-only, single-use, dismissal, installed and standalone',async({browser})=>{
  const context=await browser.newContext();await localOnly(context)
  const page=await context.newPage();await page.goto(fixture.url);await settled(page)
  // Suppress any actual heuristic event so this test isolates our event contract.
  await page.evaluate(()=>window.dispatchEvent(new Event('appinstalled')))
  await page.reload();await settled(page)
  await emit(page)
  const button=page.getByRole('button',{name:label,exact:true});await expect(button).toBeVisible()
  expect(await page.evaluate(()=>window.__pwaPromptCount||0)).toBe(0)
  await button.focus();await page.keyboard.press('Enter');await expect(button).toHaveCount(0)
  expect(await page.evaluate(()=>window.__pwaPromptCount)).toBe(1)
  await emit(page);await expect(button).toBeVisible()
  await page.evaluate(()=>window.dispatchEvent(new Event('appinstalled')));await expect(button).toHaveCount(0)
  await context.close()
  const standalone=await browser.newContext();await localOnly(standalone)
  await standalone.addInitScript(()=>{const original=window.matchMedia.bind(window);window.matchMedia=query=>{const m=original(query);if(query==='(display-mode: standalone)')Object.defineProperty(m,'matches',{value:true});return m}})
  const standalonePage=await standalone.newPage();await standalonePage.goto(fixture.url);await settled(standalonePage);await emit(standalonePage)
  await expect(standalonePage.getByRole('button',{name:label})).toHaveCount(0);await standalone.close()
})

test('installability waits for the React listener when its bundle is delayed',async({browser})=>{
  const context=await browser.newContext();await localOnly(context)
  await prepareInstallPrompt(context)
  await context.route('**/fixture.js',async route=>{
    const page=route.request().frame().page()
    // Force the manifest request to arrive before React can attach its listener.
    const requested=page.waitForRequest('**/manifest.webmanifest')
    await page.evaluate(()=>{void fetch('/manifest.webmanifest')})
    await requested
    expect(await page.evaluate(()=>window.__pwaListenerReady)).toBe(false)
    await route.continue()
  })
  const page=await context.newPage()
  for(let navigation=0;navigation<2;navigation++) {
    const manifest=page.waitForResponse('**/manifest.webmanifest')
    if(navigation===0)await page.goto(fixture.url);else await page.reload()
    await manifest
    expect(await page.evaluate(()=>window.__pwaListenerReady)).toBe(true)
    await settled(page)
    await emit(page)
    await expectInstallPrompt(page)
  }
  await context.close()
})

test('install prompt readiness waits for a delayed browser event after reload',async({browser})=>{
  const context=await browser.newContext();await localOnly(context)
  await context.addInitScript(()=>{window.__realInstallEvent=false;window.addEventListener('beforeinstallprompt',()=>{window.__realInstallEvent=true})})
  const page=await context.newPage();await page.goto(fixture.url);await settled(page)
  await page.reload();await settled(page)
  await page.evaluate(()=>{
    window.__realInstallEvent=false
    setTimeout(()=>{
      const event=new Event('beforeinstallprompt',{cancelable:true})
      event.prompt=async()=>{};event.userChoice=Promise.resolve({outcome:'dismissed'})
      window.dispatchEvent(event)
    },5500)
  })
  await expectInstallPrompt(page)
  await context.close()
})

for(const width of [390,1280])for(const theme of ['light','dark'])test(`synthetic iOS click-only hint, keyboard, layout and focus ${width} ${theme}`,async({browser})=>{
  const context=await browser.newContext({viewport:{width,height:width===390?844:800},userAgent:ios,reducedMotion:'reduce'})
  await localOnly(context)
  await context.addInitScript(mode=>{localStorage.setItem('tdspace-preview-theme',mode);document.cookie='tdspace-theme='+mode+'; Path=/';Object.defineProperty(navigator,'platform',{get:()=> 'iPhone'});Object.defineProperty(navigator,'maxTouchPoints',{get:()=>5})},theme)
  const page=await context.newPage();await page.goto(process.env.PWA_BASE_URL||fixture.url);await settled(page)
  // A desktop Chromium engine with iOS UA may emit its own prompt; consume it
  // as dismissed to test the fallback independently from real installability.
  await page.evaluate(()=>{const event=new Event('beforeinstallprompt',{cancelable:true});event.prompt=async()=>{};event.userChoice=Promise.resolve({outcome:'dismissed'});window.dispatchEvent(event)})
  await page.getByRole('button',{name:label}).click()
  const button=page.getByRole('button',{name:label,exact:true});await expect(button).toBeVisible();await expect(button).toHaveAttribute('aria-expanded','false')
  await expect(page.getByRole('status').filter({hasText:hint})).toHaveCount(0)
  await button.scrollIntoViewIfNeeded();await assertNoOverflow(page)
  await shot(page,`ios-ua-${width}-${theme}-trigger`)
  const box=await button.boundingBox();expect(box.height).toBeGreaterThanOrEqual(44);expect(box.width).toBeGreaterThanOrEqual(44)
  await button.focus();await page.keyboard.press('Enter')
  await expect(button).toHaveAttribute('aria-expanded','true');await expect(page.getByRole('status').filter({hasText:hint})).toHaveText(hint)
  expect(await button.evaluate(n=>document.activeElement===n)).toBe(true)
  await page.getByRole('status').filter({hasText:hint}).scrollIntoViewIfNeeded();await assertNoOverflow(page);await shot(page,`ios-ua-${width}-${theme}-hint`)
  const style=await button.evaluate(n=>({outline:getComputedStyle(n).outlineStyle,width:getComputedStyle(n).outlineWidth}))
  expect(style).toEqual({outline:'solid',width:'3px'})
  await page.keyboard.press('Space');await expect(button).toHaveAttribute('aria-expanded','false')
  // Equivalent CSS-pixel viewport at 200% zoom.
  await page.setViewportSize({width:Math.floor(width/2),height:width===390?422:400});await button.click();await assertNoOverflow(page)
  await context.close()
})

test('real loopback worker update A→B claims open tab without reload, unrelated cache survives; private requests never cached',async({browser})=>{
  const context=await browser.newContext();await localOnly(context)
  const page=await context.newPage();await page.goto(fixture.url);await settled(page)
  await page.waitForFunction(async()=>{const r=await navigator.serviceWorker.getRegistration();return r?.active?.state==='activated'&&!r.installing&&!r.waiting})
  await page.evaluate(async()=>{
    window.__pwaDocumentIdentity='open-form-state'
    for(const name of ['tds-pwa-v0','another-app']){const cache=await caches.open(name);await cache.put('/owned-fixture',new Response('fixture'))}
  })
  const headers=(await context.request.get(fixture.url+'/sw.js')).headers();expect(headers['cache-control']).toBe('no-cache, no-store, must-revalidate')
  await context.request.post(fixture.url+'/__worker-release')
  await page.evaluate(async()=>{
    const changed=new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true}))
    await (await navigator.serviceWorker.getRegistration()).update();await changed
  })
  expect(await page.evaluate(()=>window.__pwaDocumentIdentity)).toBe('open-form-state')
  await expect.poll(()=>page.evaluate(()=>caches.keys())).toEqual(['another-app'])
  for(const url of ['/api/session?x=1','/api/users/me','/admin/api/users','/learn/1?lesson=1','/account','/login','/_staging-gate/login']) {
    await page.evaluate(async url=>{await fetch(url,{headers:{RSC:'1','Next-Router-Prefetch':'1'}});await fetch(url,{method:'POST',body:'fixture'})},url)
  }
  await expect.poll(()=>page.evaluate(()=>caches.keys())).toEqual(['another-app'])
  await page.goto(fixture.url+'/admin');expect(await page.locator('link[rel="manifest"]').count()).toBe(0);await expect(page.getByRole('button',{name:label})).toHaveCount(0)
  await context.setOffline(true)
  const response=await page.goto(fixture.url+'/learn/private-offline').catch(()=>null)
  expect(response).toBeNull()
  await context.close()
})

test('production signed-in navigation, auth/session responses and logout leave no content caches',async({browser})=>{
  test.skip(!process.env.PWA_BASE_URL || !process.env.PUBLIC_SOCIAL_FIXTURES,'Owned production fixture required')
  const data=JSON.parse(fs.readFileSync(process.env.PUBLIC_SOCIAL_FIXTURES,'utf8'))
  const context=await browser.newContext();await localOnly(context)
  const page=await context.newPage();await page.goto(process.env.PWA_BASE_URL);await settled(page)
  const login=await context.request.post(process.env.PWA_BASE_URL+'/admin/api/users/login',{data:data.learner})
  expect(login.status()).toBe(200)
  // API response and cookies stay in memory; no storageState or credential logs.
  for(const pathname of ['/account','/learn','/login',data.protectedLessons[0].path]) {
    await page.goto(process.env.PWA_BASE_URL+pathname);await page.locator('[data-site-footer]').waitFor()
    await page.evaluate(async()=>{for(const path of ['/admin/api/users/me','/api/users/me','/account?fixture=prefetch'])await fetch(path,{headers:{RSC:'1','Next-Router-Prefetch':'1'}})})
    expect(await page.evaluate(()=>caches.keys())).toEqual([])
  }
  await context.request.post(process.env.PWA_BASE_URL+'/admin/api/users/logout')
  await page.goto(process.env.PWA_BASE_URL+'/account');expect(new URL(page.url()).pathname).toBe('/login')
  expect(await page.evaluate(()=>caches.keys())).toEqual([])
  await context.setOffline(true)
  const response=await page.goto(process.env.PWA_BASE_URL+'/learn?offline=1').catch(()=>null)
  expect(response).toBeNull()
  await context.close()
})

test('genuine Chromium manifest/installability diagnostics on production loopback',async({playwright},info)=>{
  test.skip(!process.env.PWA_BASE_URL,'Requires production Next fixture runner')
  // Ephemeral Playwright contexts are incognito and cannot emit install events.
  // Use a fresh regular profile without relaxing browser engagement heuristics.
  const profile=fs.mkdtempSync(path.join(process.env.TMPDIR||os.tmpdir(),'tds-pwa-installability-'))
  const context=await playwright.chromium.launchPersistentContext(profile,{...require('./browser-launch.cjs').chromiumLaunchOptions(),channel:'chromium'})
  await localOnly(context)
  await prepareInstallPrompt(context)
  const page=await context.newPage();await page.goto(process.env.PWA_BASE_URL);await settled(page)
  await page.locator('h1').first().click()
  const session=await context.newCDPSession(page)
  const manifest=await session.send('Page.getAppManifest');expect(manifest.errors).toEqual([])
  const diagnostics=await session.send('Page.getInstallabilityErrors');expect(diagnostics.installabilityErrors).toEqual([])
  await expectInstallPrompt(page)
  const eventTimings=[{document:'initial',afterNavigationMs:await page.evaluate(()=>window.__realInstallEventAt)}]
  const parsed=JSON.parse(manifest.data);expect(parsed.start_url).toBe('/');expect(parsed.scope).toBe('/')
  expect(await page.locator('link[rel="manifest"]').count()).toBe(1)
  expect(await page.locator('link[rel="apple-touch-icon"]').count()).toBe(1)
  expect(await page.locator('meta[name="apple-mobile-web-app-capable"]').getAttribute('content')).toBe('yes')
  expect(await page.locator('meta[name="theme-color"]').getAttribute('content')).toBe('#090c1c')
  const button=page.getByRole('button',{name:label});await expect(button).toBeVisible()
  for(const theme of ['light','dark']) {
    await page.evaluate(mode=>{localStorage.setItem('tdspace-preview-theme',mode);document.cookie='tdspace-theme='+mode+'; Path=/'},theme)
    await page.reload();await settled(page);await expectInstallPrompt(page)
    eventTimings.push({document:theme,afterNavigationMs:await page.evaluate(()=>window.__realInstallEventAt)})
    for(const width of [390,1280]){await page.setViewportSize({width,height:width===390?844:800});await button.scrollIntoViewIfNeeded();await assertNoOverflow(page);await shot(page,`chromium-real-${width}-${theme}-trigger`)}
  }
  for(const asset of ['/manifest.webmanifest','/sw.js','/icons/pwa-192.png','/icons/pwa-512.png','/icons/pwa-maskable-512.png','/apple-touch-icon.png']) {
    const response=await context.request.get(process.env.PWA_BASE_URL+asset);expect(response.status()).toBe(200)
    expect(response.headers()['content-type']).toMatch(asset.endsWith('.png')?/image\/png/:asset.endsWith('.js')?/(application|text)\/javascript/:/application\/manifest\+json/)
    if(asset==='/sw.js')expect(response.headers()['cache-control']).toBe('no-cache, no-store, must-revalidate')
  }
  const evidence={browser:context.browser().version(),profile:'fresh regular profile, no installability bypass flags',eventTimings,manifestErrors:manifest.errors,installabilityErrors:diagnostics.installabilityErrors,realBeforeInstallPrompt:await page.evaluate(()=>window.__realInstallEvent)}
  await info.attach('genuine-installability.json',{body:JSON.stringify(evidence,null,2),contentType:'application/json'})
  if(process.env.PWA_EVIDENCE)fs.writeFileSync(process.env.PWA_EVIDENCE,JSON.stringify(evidence,null,2))
  await page.goto(process.env.PWA_BASE_URL+'/admin');expect(await page.locator('link[rel="manifest"],link[rel="apple-touch-icon"],meta[name="apple-mobile-web-app-capable"]').count()).toBe(0)
  await expect(page.getByRole('button',{name:label})).toHaveCount(0)
  expect(await page.evaluate(()=>caches.keys())).toEqual([])
  await context.close()
})
