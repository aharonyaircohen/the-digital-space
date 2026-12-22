// Read-only fixture SSR + isolated hydration; never connects to CMS or third parties.
// Run from repository: NODE_PATH=/srv/ops/qa/node_modules node ops/qa/external-links.browser.mjs
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {createServer} from 'node:http'
import {readFileSync, existsSync, statSync, mkdirSync} from 'node:fs'
import {resolve, join} from 'node:path'
import {linkFixture} from '../../tests/external-links-bundle.mjs'
import {articleSource} from '../../site/articles-source.ts'
const require = createRequire(import.meta.url)
const {chromium} = require('playwright')
const {build} = require('esbuild')
const root = process.cwd()
const shots = resolve(process.env.QA_SHOTS_DIR || resolve(root, '../shots'))
mkdirSync(shots, {recursive:true})
const fixture = await linkFixture()
const client = await build({entryPoints:['tests/external-links-client-fixture.tsx'],bundle:true,write:false,platform:'browser',format:'iife',banner:{js:'var process = {env: {}};'},jsx:'automatic',define:{'process.env.NODE_ENV':'"development"','process.env.NEXT_PUBLIC_LINK_ORIGIN':'"https://fixture.example.invalid"'},loader:{'.css':'empty'}})
const css = ['app/tokens.css','site/site.css','site/brand-footer.css','site/system-detail.css','site/article-image.css'].filter(existsSync).map(file=>readFileSync(file,'utf8')).join('\n')
const html = '<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><style>'+css+'</style></head><body><div class="site-content">'+fixture.renderFixture(articleSource())+await fixture.renderGenericLanding('/inside')+'</div><div id="hydrate-links">'+fixture.renderAdapters('https://outside.example.invalid/resource')+'</div><script src="/client.js"></script></body></html>'
const server = createServer((req,res)=>{
  const path = new URL(req.url,'http://fixture.local').pathname
  if(path==='/client.js'){res.setHeader('content-type','text/javascript');res.end(client.outputFiles[0].text);return}
  const file=resolve(root,'public','.'+decodeURIComponent(path))
  if(file.startsWith(join(root,'public')+'/') && existsSync(file) && statSync(file).isFile()){
    const ext=file.split('.').at(-1);res.setHeader('content-type',({svg:'image/svg+xml',jpg:'image/jpeg',png:'image/png',woff2:'font/woff2',css:'text/css'})[ext]||'application/octet-stream');res.end(readFileSync(file));return
  }
  if(/\.(png|jpg|webp|gif|pdf|woff2?)$/.test(path)){res.statusCode=404;res.end();return}
  res.setHeader('content-type','text/html; charset=utf-8');res.end(html)
})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
const origin='http://127.0.0.1:'+server.address().port
let browser
try {
  browser=await chromium.launch({headless:true,executablePath:process.env.QA_CHROME_PATH || '/usr/bin/google-chrome',args:['--no-sandbox','--disable-dev-shm-usage','--disable-partial-raster']})
  const context=await browser.newContext()
  const outbound=[]
  await context.route('**/*',async route=>{
    if(new URL(route.request().url()).origin===origin) return route.continue()
    outbound.push({url:route.request().url(),referer:route.request().headers().referer})
    await route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html><body>controlled offline destination</body></html>'})
  })
  const page=await context.newPage()
  const errors=[]
  page.on('pageerror',error=>{errors.push(error.message);console.error('BROWSER ERROR',error.message)})
  let count
  const lightCaptures = new Map()
  for(const width of [390,1280]) for(const dark of [false,true]){
    await page.setViewportSize({width,height:900})
    await page.goto(origin,{waitUntil:'networkidle'})
    await page.waitForFunction(()=>typeof window.changeLink==='function')
    await page.evaluate(dark=>{document.documentElement.toggleAttribute('data-dark',dark);document.documentElement.toggleAttribute('data-light',!dark);document.documentElement.style.colorScheme=dark?'dark':'light'},dark)
    count=await page.locator('a[href]').evaluateAll((anchors,origin)=>{
      for(const a of anchors){
        const u=new URL(a.getAttribute('href'),origin)
        const external=/^https?:$/.test(u.protocol)&&![origin,'https://gameofcreation.tech','http://gameofcreation.tech','https://fixture.example.invalid'].includes(u.origin)
        if(a.target!==(external?'_blank':''))throw Error('wrong target '+a.outerHTML)
        if(external && !['noopener','noreferrer'].every(t=>a.relList.contains(t)))throw Error('unsafe rel '+a.outerHTML)
        if(a.relList.contains('opener'))throw Error('opener token')
      }
      return anchors.length
    },origin)
    assert.ok(count>60)
    const external=page.locator('.brand-social a[target="_blank"]').first()
    const before=page.url()
    const popupPromise=page.waitForEvent('popup')
    await external.click()
    const popup=await popupPromise
    await popup.waitForLoadState('domcontentloaded')
    assert.equal(await popup.evaluate(()=>window.opener),null)
    assert.equal(page.url(),before)
    assert.equal(outbound.findLast(item=>item.url===popup.url()).referer,undefined)
    await popup.close()
    const component=page.locator('h3 a[href*="aliexpress"]').first()
    const componentPopupPromise=page.waitForEvent('popup')
    await component.focus();await page.keyboard.press('Enter')
    const componentPopup=await componentPopupPromise
    await componentPopup.waitForLoadState('domcontentloaded')
    assert.equal(await componentPopup.evaluate(()=>window.opener),null)
    assert.equal(page.url(),before)
    await componentPopup.close()
    assert.equal(await page.locator('[data-component-sources] a').count(),6)
    const backup = page.locator('[data-component-sources] a').first()
    const backupPopupPromise = page.waitForEvent('popup')
    await backup.click()
    const backupPopup = await backupPopupPromise
    await backupPopup.waitForLoadState('domcontentloaded')
    assert.equal(await backupPopup.evaluate(()=>window.opener),null)
    assert.equal(page.url(),before)
    assert.equal(outbound.findLast(item=>item.url===backupPopup.url()).referer,undefined)
    await backupPopup.close()
    await page.evaluate(()=>window.changeLink('/inside'))
    assert.equal(await page.locator('#hydrate-links a[target]').count(),0)
    await page.evaluate(()=>window.changeLink('https://outside.example.invalid/changed'))
    assert.equal(await page.locator('#hydrate-links a[target="_blank"]').count(),3)
    await page.locator('a[href="#inside"]').first().click()
    assert.ok(page.url().endsWith('#inside'))
    assert.equal(context.pages().length,1)
    await page.locator('a[href="/inside"]').first().click()
    await page.waitForURL(origin+'/inside')
    assert.equal(context.pages().length,1)
    await page.evaluate(dark=>{document.documentElement.toggleAttribute('data-dark',dark);document.documentElement.toggleAttribute('data-light',!dark);document.documentElement.style.colorScheme=dark?'dark':'light';scrollTo(0,0)},dark)
    assert.equal(await page.locator('html').getAttribute('dir'),'rtl')
    assert.equal(await page.locator('html').evaluate(node=>node.hasAttribute('data-dark')),dark)
    assert.equal(await page.locator('html').evaluate(node=>node.hasAttribute('data-light')),!dark)
    const capture = await page.screenshot({path:join(shots,`external-links-${width}-${dark?'dark':'light'}-rtl.png`)})
    if (dark) assert.ok(!capture.equals(lightCaptures.get(width)), 'Theme screenshots must show distinct paint')
    else lightCaptures.set(width, capture)
    console.log(JSON.stringify({ok:true,width,dark,rtl:true,anchors:count,popupOpener:null,refererAbsent:true,internalSameTab:true,dynamicHydrated:true}))
  }
  assert.deepEqual(errors,[])
  await context.close()
  console.log('PASS offline actual-renderer fixture SSR + adapter hydration; four RTL screenshots. No live-site/deployed verification.')
} finally {if(browser)await browser.close();await new Promise(resolve=>server.close(resolve))}
