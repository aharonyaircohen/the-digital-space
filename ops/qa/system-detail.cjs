'use strict'
// Real production presentation + hydration, canonical CMS fixture, no database.
// SYSTEM_DETAIL_BASE_URL instead audits the staging route read-only. Never submit
// forms or navigate outbound links. Local checklist state is the only write.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const {createRequire} = require('node:module')
const {execFileSync} = require('node:child_process')
const {chromium} = require('playwright')
const {chromiumLaunchOptions} = require('./browser-launch.cjs')
const {captureMaskedScreenshot} = require('./visual-baseline-masking.cjs')
const root = path.resolve(process.env.SYSTEM_DETAIL_REPO || path.join(__dirname, '../..'))
const requireRepo = createRequire(path.join(root, 'package.json'))
const React = requireRepo('react')
const {renderToString} = requireRepo('react-dom/server')
const {buildSync} = requireRepo('esbuild')
const read = file => fs.readFileSync(path.join(root,file),'utf8')
const manualSource = JSON.parse(read('content/manual-ro-vortex.json'))
const article = manualSource.markdown
const generic = '# Future system\n\nOriginal introduction.\n\n## Unknown section\n\n1. First original step.\n2. [Original link](https://example.invalid/path?x=1&y=2)\n\nOriginal conclusion.'
const shots = process.env.SYSTEM_DETAIL_SHOTS
const remote = process.env.SYSTEM_DETAIL_BASE_URL
if(remote) assert.equal(new URL(remote).origin,'https://course-hub-private-preview.onrender.com','staging only; parent owns staging audit lock')
const buildSHA = execFileSync('git',['rev-parse','HEAD'],{cwd:root,timeout:10000,encoding:'utf8'}).trim()
const uncommittedCandidate = !remote && Boolean(execFileSync('git',['status','--porcelain','--untracked-files=normal'],{cwd:root,timeout:10000,encoding:'utf8'}).trim())
const results = {buildSHA,uncommittedCandidate,mode:remote?'staging':'production-component-fixture',cells:[]}
function bundled(entry, platform) {
  return buildSync({stdin:{contents:entry,resolveDir:root,loader:'tsx'},bundle:true,platform,format:platform==='node'?'cjs':'iife',jsx:'automatic',write:false,
    external:platform==='node'?['react','react-dom','react/jsx-runtime']:[], define:{'process.env.NODE_ENV':'"production"','process.env':'{}'}}).outputFiles[0].text
}
async function fixtureServer() {
  const nodeBundle = bundled("export {SystemDetail} from './site/system-detail'; export {publicSystemArticle} from './content/public-system-article'; export {PortalFrame} from './app/(learner)/_components/portal-frame'",'node')
  const moduleObject = {exports:{}}
  new Function('require','module','exports',nodeBundle)(requireRepo,moduleObject,moduleObject.exports)
  const {SystemDetail, PortalFrame, publicSystemArticle} = moduleObject.exports
  const client = bundled(`import React from 'react'; import {hydrateRoot} from 'react-dom/client'; import {SystemDetail} from './site/system-detail'; hydrateRoot(document.getElementById('fixture'), <SystemDetail {...window.__props} />); window.__hydrated = true;`,'browser')
  const parsed = JSON.parse(read('content/manual-ro-vortex.json'))
  // Derive the first stable image identity through the production adapter.
  const adapterBundle = bundled("export {systemViewModel} from './content/manual-system'",'node')
  const adapter = {exports:{}}
  new Function('require','module','exports',adapterBundle)(requireRepo,adapter,adapter.exports)
  const firstId = adapter.exports.systemViewModel(parsed.markdown).components[0].id
  const server = http.createServer(async (req,res)=>{
    const pathname = new URL(req.url,'http://fixture').pathname
    if(pathname==='/images/systems/manual-ro-vortex-hero-v3.jpg') {
      res.setHeader('content-type','image/jpeg');return res.end(fs.readFileSync(path.join(root,'public',pathname)))
    }
    if(pathname==='/client.js'){res.setHeader('content-type','text/javascript');return res.end(client)}
    if(pathname.startsWith('/courses/masa-banishima/fonts/')) {
      const name = path.basename(pathname)
      if(!/^[a-zA-Z0-9._-]+\.woff2$/.test(name)){res.writeHead(404);return res.end()}
      res.setHeader('content-type','font/woff2');return res.end(fs.readFileSync(path.join(root,'public/courses/masa-banishima/fonts',name)))
    }
    if(pathname==='/verified.svg'){res.setHeader('content-type','image/svg+xml');return res.end('<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><rect width="48" height="48" fill="blue"/></svg>')}
    if(pathname==='/missing.png'){res.writeHead(404);return res.end()}
    const isGeneric = pathname==='/systems/generic-fixture'
    const props = {article:isGeneric?generic:pathname==='/systems/revision-fixture'?article+'\n':article,slug:pathname==='/systems/revision-fixture'?'manual-ro-vortex':pathname.split('/').pop(),title:'Future system',
      ...(pathname==='/systems/media-fixture'?{images:{[firstId]:'/missing.png'}}:pathname==='/systems/valid-media-fixture'?{images:{[firstId]:'/verified.svg'}}:{})}
    // Exercise the same projection as the route with an existing stale CMS row.
    if(pathname==='/systems/manual-ro-vortex') props.article = publicSystemArticle('manual-ro-vortex', '# Old CMS title\n\nBuilding-yama-v1.0 - קובצי המקור נשמרים מקומית')
    const html = renderToString(await PortalFrame({variant:'system-detail',children:React.createElement('div',{id:'fixture'},React.createElement(SystemDetail,props))}))
    res.setHeader('content-type','text/html; charset=utf-8');res.setHeader('x-build-sha',buildSHA)
    res.end(`<!doctype html><html lang="he" dir="rtl" data-${new URL(req.url,'http://fixture').searchParams.get('theme')==='light'?'light':'dark'}><head><style>${read('app/tokens.css')}\n${read('site/system-detail.css')}\nbody{margin:0;background:var(--night);color:var(--on-night)}</style></head><body>${html}<script>window.__props=${JSON.stringify(props).replaceAll('<','\\u003c')}</script><script src="/client.js"></script></body></html>`)
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  return {server,base:`http://127.0.0.1:${server.address().port}`}
}
function expectedText(markdown){return markdown.trim().split(/\n+/).map(s=>s.replace(/^#{1,2} |^- |^\d+\. /g,'').replace(/^סרטונים$/,'סרטוני הדגמה').replace(/\[([^\]]+)\]\([^)]+\)/g,'$1')).join('')}
async function geometry(page,width) {
  const errors = await page.locator('.system-detail').evaluate((article,width)=>{
    const errors=[]
    for(const node of article.querySelectorAll('h1,h2,h3,p,a,li,dd,label')) {
      const rect=node.getBoundingClientRect()
      if(rect.left<-.5 || rect.right>width+.5 || node.scrollWidth>node.clientWidth+1) errors.push(node.tagName+':'+node.textContent.slice(0,40))
    }
    return errors
  },width)
  assert.deepEqual(errors,[],'no clipped text/descendants')
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
}
async function main(){
  const fixture = remote?null:await fixtureServer()
  const browser = await chromium.launch(chromiumLaunchOptions())
  const base = remote || fixture.base
  try {
    for(const width of [390,1280,320,768]) for(const theme of ['light','dark']) {
      const context=await browser.newContext({viewport:{width,height:width===390?844:900},colorScheme:theme,reducedMotion:'reduce'})
      try {
        if(remote && results.cells.length) await new Promise(resolve=>setTimeout(resolve,3000))
        if(remote) await context.addCookies([{name:'tdspace-theme',value:theme,url:base}])
        // Provider playback is external; exercise real iframe geometry with inert responses.
        await context.route('https://www.youtube-nocookie.com/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Demo video fixture</title>'}))
        const page=await context.newPage(); const errors=[]
        page.on('pageerror',e=>errors.push(e.message))
        page.on('console',m=>{if(m.type()==='error' && !m.text().includes('404'))errors.push(m.text())})
        const url=new URL('/systems/manual-ro-vortex',base);url.searchParams.set('theme',theme)
        const response=await page.goto(url.href,{waitUntil:'networkidle',timeout:45000})
        assert.equal(response.status(),200)
        await page.evaluate(()=>document.fonts.ready)
        assert.equal(await page.locator('html').getAttribute('dir'),'rtl')
        const resolvedTheme=await page.locator('html').evaluate(el=>el.hasAttribute('data-light')?'light':el.hasAttribute('data-dark')?'dark':null)
        assert.equal(resolvedTheme,theme,'explicit theme resolved')
        assert.equal(await page.locator('.system-detail h1').count(),1)
        assert.equal(await page.locator('.system-component').count(),7)
        const callout=page.getByRole('complementary',{name:'חשוב לפני שמשנים רכיבים'})
        assert.equal(await callout.count(),1)
        assert.equal(await callout.locator('h2').textContent(),'חשוב לפני שמשנים רכיבים')
        assert.equal(await callout.locator('p').textContent(),'הרכיבים במערכת ההדגמה הזו לא נבחרו במקרה - הם נמדדו והותאמו לעבוד יחד כמכלול מאוזן, מתוך מאמץ לבחור בכל פרמטר את הרכיב האיכותי והמתאים ביותר. החלפה של רכיב בודד (כמו משאבה, ממברנה, וסת או מחבר) עלולה להפר את האיזון הזה ולפגוע בזרימה, בלחץ, בנוחות בעבודה או בתוצאה הסופית.')
        assert.equal(await callout.evaluate(el=>getComputedStyle(el).direction),'rtl')
        assert.equal(await callout.evaluate(el=>el.nextElementSibling?.tagName==='H2'&&el.nextElementSibling?.nextElementSibling?.classList.contains('system-grid')),true,'directly before components heading and list')
        const calloutBox=await callout.boundingBox()
        const componentsBox=await page.locator('.system-grid').boundingBox()
        assert.ok(calloutBox.y+calloutBox.height<=componentsBox.y,'callout precedes components visually')
        assert.doesNotMatch(await callout.textContent(),/[\u2010-\u2015\u2212]/u)

        assert.equal(await page.locator('.system-badges .system-type').count(),2)
        for(const area of ['.system-hero','.system-note']) assert.equal(await page.locator(`${area} p[data-demo-disclaimer]`).textContent(),'כהדגמה של רעיון ולא כמוצר מאושר')
        assert.deepEqual(await page.locator('.system-media svg').evaluateAll(nodes=>nodes.map(n=>n.dataset.componentIcon)),['vessel','stirrer','tubing','generator','diffuser','gasket','charging'])
        assert.equal(await page.locator('.system-media svg path').evaluateAll(nodes=>new Set(nodes.map(n=>n.getAttribute('d'))).size),7)
        for(const spec of ['A 12mm (XY-1016)','ID 8mm x OD 10mm','Plug Type: White EU']) {
          const isolated=page.locator('.system-specs bdi').filter({hasText:spec})
          assert.equal(await isolated.count(),1)
          assert.equal(await isolated.getAttribute('dir'),'ltr')
          assert.equal(await isolated.evaluate(el=>getComputedStyle(el).direction),'ltr')
        }
        assert.equal(await page.locator('.system-steps > li').count(),4)
        const photo=page.locator('.system-showcase img')
        assert.equal(await photo.count(),1)
        assert.equal(await photo.getAttribute('src'),'/images/systems/manual-ro-vortex-hero-v3.jpg')
        assert.equal(await photo.evaluate(el=>el.complete&&el.naturalWidth===1024&&el.naturalHeight===1024),true)
        assert.equal(await photo.evaluate(el=>getComputedStyle(el).objectFit),'contain')
        assert.ok(await photo.getAttribute('alt'))
        const hero=await page.locator('.system-hero').boundingBox()
        const image=await photo.boundingBox()
        const frame=await page.locator('.system-showcase-frame').boundingBox()
        assert.ok(Math.abs(frame.width/frame.height-1)<.003,'photo frame matches approved crop without sidebars')
        assert.ok(Math.abs(image.width-frame.width)<1&&Math.abs(image.height-frame.height)<1,'photo fills frame')
        if(width>=900) {
          assert.ok(hero.x>image.x+image.width,'RTL split places text right and photograph left')
          assert.ok(hero.y<image.y+image.height&&image.y<hero.y+hero.height,'desktop columns overlap vertically')
          const photoCard=await page.locator('.system-showcase').boundingBox()
          assert.ok(Math.abs(hero.width-photoCard.width)<1,'balanced equal desktop columns')
        } else {
          assert.ok(image.y>=hero.y+hero.height,'mobile photo follows hero copy')
          if(width===390) assert.ok(image.height<=width,'native square photo stays inside mobile viewport')
        }
        for(const target of ['.system-detail h1','.system-intro']) assert.ok((await page.locator(target).textContent()).includes('העשרה במימן'),'hydrogen stated up front')
        assert.doesNotMatch(await page.locator('.system-detail').textContent(),/Building-yama|טלגרם|אין בהם דיבור|התיאור כאן מבוסס|כלא רשומים|לצורך ארכיון|קובצי המקור|נשמרים מקומית|מה חסר בתיעוד|תמונות או צילומי מסך מההרכבה/)
        assert.equal(await page.locator('.system-source-section').filter({has:page.getByRole('heading',{name:'סרטוני הדגמה',exact:true})}).locator('p').textContent(),'שלושה סרטוני הדגמה קצרים (ללא דיבור) שמראים את המערכת בפעולה: מילוי והזרקת מימן, מדידת חיזור (ORP), והמערבולת במערבל המגנטי.')

        const frames=page.locator('.system-videos iframe')
        assert.equal(await frames.count(),3)
        assert.equal(await page.locator('.system-source-section').filter({has:page.getByRole('heading',{name:'סרטוני הדגמה',exact:true})}).locator('p bdi').filter({hasText:'ORP'}).evaluate(el=>el.outerHTML),'<bdi dir="ltr">ORP</bdi>')
        assert.deepEqual(await frames.evaluateAll(nodes=>nodes.map(el=>el.getAttribute('src'))),['Uey2f7YgNug','vUYeawp1gf8','y8I_OCgiWgg'].map(id=>'https://www.youtube-nocookie.com/embed/'+id))
        assert.deepEqual(await frames.evaluateAll(nodes=>nodes.map(el=>el.getAttribute('title'))),['מילוי והזרקת מימן','מדידת חיזור','מערבולת במערבל מגנטי'])
        for(const frame of await frames.all()) {
          assert.equal(await frame.getAttribute('loading'),'lazy')
          const box=await frame.boundingBox()
          assert.ok(Math.abs(box.width/box.height-9/16)<.003,'reserved Shorts aspect ratio')
        }
        assert.equal(await page.locator('.system-videos').evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length),width>=900?3:1)
        for(const heading of ['עיקרון המימן','חיבור המימן','מדידות','בטיחות','סרטוני הדגמה']) assert.equal(await page.getByRole('heading',{name:heading,exact:true}).count(),1)
        assert.equal(await page.locator('.system-detail').evaluate(el=>/[\u2013\u2014]/u.test(el.textContent)),false)

        assert.equal(await page.locator('.system-note h2').count(),0)
        assert.equal(await page.locator('.system-grid').evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length),width>=900?2:1)
        const text=await page.locator('.system-detail').evaluate(el=>{
          const clone=el.cloneNode(true)
          clone.querySelectorAll('[data-derived-summary],[data-derived-media],[data-component-callout],[data-component-sources],.system-type,[data-demo-disclaimer],[aria-hidden="true"],label,style').forEach(n=>n.remove())
          return clone.textContent
        })
        assert.equal(text,expectedText(article),'exact complete source prose once, excluding derived summary')
        assert.deepEqual(await page.locator('.system-detail a:not([data-component-sources] a)').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('href'))),[...article.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)].map(m=>m[1]))
        // The real hydrated cards carry store data in every RTL/theme cell.
        const sourceRows = page.locator('[data-component-sources]')
        assert.equal(await sourceRows.count(),7)
        const mainIds = ['1005009149590439','1005012750788367','1005008734356834','1005007129323527','1005009505684746','1005003985527386','1005013144629968']
        const backupIds = ['1005012873385420','1005012751172333','1005005748983426',null,'1005012201988960','1005013761311915','1005011771576299']
        for (let i=0;i<7;i++) {
          const card = page.locator('.system-component').nth(i)
          const mainUrl = `https://he.aliexpress.com/item/${mainIds[i]}.html`
          assert.equal(await card.locator('h3 a').getAttribute('href'),mainUrl)
          const row = card.locator('[data-component-sources]')
          if (backupIds[i]) {
            const link = row.locator('a')
            assert.equal(await link.getAttribute('href'),`https://he.aliexpress.com/item/${backupIds[i]}.html`)
            assert.equal((await link.textContent()).replace(/\s*↗/,''),'גיבוי (חנות אחרת)')
            assert.equal(await row.locator('p').textContent(),manualSource.componentSources[mainUrl].backup.note)
            await link.focus()
            assert.equal(await link.evaluate(el=>el.matches(':focus-visible') && getComputedStyle(el).outlineStyle==='solid'),true)
            const box = await link.boundingBox()
            assert.ok(box.height>=44,'backup link touch target')
          } else {
            assert.equal(await row.locator('a').count(),0)
            assert.equal(await row.locator('.system-unique').innerText(),'ייחודי')
            assert.equal(await row.innerText(),'גיבוי: ייחודי (נמכר בחנות אחת ב-AliExpress)')
          }
        }
        for (const link of await page.locator('.system-detail a').all()) {
          assert.equal(await link.getAttribute('target'),'_blank')
          assert.equal(await link.getAttribute('rel'),'noopener noreferrer')
        }
        assert.equal(await page.locator('.system-detail').evaluate(el=>el.innerHTML.includes(['100500','6368997947'].join(''))),false)
        await geometry(page,width)
        assert.equal(await page.locator('img').evaluateAll(nodes=>nodes.some(n=>!n.complete||!n.naturalWidth)),false)
        const checks=page.locator('.system-check input')
        assert.equal(await checks.count(),7)
        const first=checks.first()
        assert.equal(await first.isChecked(),false)
        await first.focus();await page.keyboard.press('Space');assert.equal(await first.isChecked(),true)
        assert.equal(await first.evaluate(el=>getComputedStyle(el.parentElement).outlineStyle),'solid','visible keyboard focus')
        assert.ok(await first.getAttribute('aria-labelledby'))
        const componentSource=article.split('## הרכיבים\n\n')[1].split('\n\n')[0]
        const names=[...componentSource.matchAll(/^\d+\. \[([^\]]+)\]/gm)].map(m=>m[1])
        for(const name of names) assert.equal(await page.getByRole('checkbox',{name,exact:true}).count(),1)
        assert.deepEqual(errors,[],'before reload hydration errors')
        assert.ok(await page.evaluate(()=>Object.values(localStorage).includes('1')), 'choice persisted: '+JSON.stringify(await page.evaluate(()=>({...localStorage}))))
        await page.reload({waitUntil:'networkidle'});await page.waitForFunction(()=>document.querySelector('.system-check input').checked)
        await checks.first().uncheck()
        for(const target of await page.locator('.system-check,.system-component h3 a,[data-component-sources] a').all()) {
          const box=await target.boundingBox(); assert.ok(box.width>=44&&box.height>=44,'44px component target')
        }
        assert.deepEqual(errors,[],'no console/hydration errors')
        if(shots && [390,1280].includes(width)) {fs.mkdirSync(shots,{recursive:true});await callout.scrollIntoViewIfNeeded();const {bytes:detailBytes}=await captureMaskedScreenshot(page);fs.writeFileSync(path.join(shots,`component-callout-${width}-${theme}.png`),detailBytes);await sourceRows.first().scrollIntoViewIfNeeded();const {bytes:backupBytes}=await captureMaskedScreenshot(page);fs.writeFileSync(path.join(shots,`component-backups-${width}-${theme}.png`),backupBytes);const {bytes}=await captureMaskedScreenshot(page,{fullPage:true});fs.writeFileSync(path.join(shots,`system-detail-${width}-${theme}.png`),bytes)}
        const contrastFailures=await page.locator('.system-detail').evaluate(article=>{
          const lum=value=>{const c=value.match(/[\d.]+/g).slice(0,3).map(Number).map(x=>{x/=255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4});return c[0]*.2126+c[1]*.7152+c[2]*.0722}
          const failures=[]
          for(const node of article.querySelectorAll('h1,h2,h3,p,a,dt,dd,strong,.system-type')){
            let bg='rgb(255,255,255)'
            for(let parent=node;parent;parent=parent.parentElement){const fill=getComputedStyle(parent).backgroundColor;if(fill!=='rgba(0, 0, 0, 0)'){bg=fill;break}}
            const fg=getComputedStyle(node).color;const values=[lum(fg),lum(bg)].sort((a,b)=>a-b);const ratio=(values[1]+.05)/(values[0]+.05)
            if(ratio<4.5) failures.push({text:node.textContent.slice(0,30),fg,bg,ratio})
          }
          return failures
        })
        assert.deepEqual(contrastFailures,[],'AA text contrast')
        assert.equal(await page.locator('.system-steps li').first().evaluate(el=>getComputedStyle(el,'::before').content),'\"\"')
        results.cells.push({url:page.url(),status:response.status(),width,theme,resolvedTheme,rtl:true,buildSHA:response.headers()['x-build-sha']||null,passed:true})
      } finally {await context.close()}
    }
    if(!remote) {
      // Failed media, malformed storage, blocked/quota storage, generic source and no JS.
      for(const mode of ['valid-image','broken-image','malformed-storage','blocked-storage','quota-storage','generic','no-js']) {
        const context=await browser.newContext({viewport:{width:390,height:844},javaScriptEnabled:mode!=='no-js'})
        if(mode==='blocked-storage') await context.addInitScript(()=>{Storage.prototype.getItem=()=>{throw new Error('blocked')};Storage.prototype.setItem=()=>{throw new Error('blocked')}})
        if(mode==='quota-storage') await context.addInitScript(()=>{Storage.prototype.setItem=()=>{throw new Error('quota')}})
        if(mode==='malformed-storage') await context.addInitScript(()=>{Storage.prototype.getItem=()=>'{"corrupt":true}'})
        await context.route('https://www.youtube-nocookie.com/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html>'}))
        const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message))
        const route=mode==='valid-image'?'valid-media-fixture':mode==='broken-image'?'media-fixture':mode==='generic'?'generic-fixture':'manual-ro-vortex'
        await page.goto(`${base}/systems/${route}?theme=light`,{waitUntil:'networkidle'})
        if(mode==='valid-image'){assert.equal(await page.locator('.system-media img').count(),1);assert.equal(await page.locator('.system-media img').evaluate(el=>el.complete&&el.naturalWidth>0),true);assert.equal(await page.locator('.system-media svg').count(),6)}
        if(['valid-image','broken-image','generic'].includes(mode)) assert.equal(await page.locator('[data-demo-disclaimer]').count(),0)
        if(mode==='broken-image'){assert.equal(await page.locator('.system-media img').count(),0);assert.equal(await page.locator('.system-media svg').count(),7);assert.equal(await page.locator('.system-media svg').first().getAttribute('data-component-icon'),'vessel')}
        if(mode.includes('storage')){const box=page.locator('.system-check input').first();assert.equal(await box.isChecked(),false);await box.check();assert.equal(await box.isChecked(),true)}
        if(mode==='generic'){assert.equal(await page.locator('[data-component-callout]').count(),0);assert.equal(await page.locator('.system-generic').textContent(),expectedText(generic));assert.equal(await page.locator('.system-component').count(),0)}
        if(mode==='no-js'){assert.equal(await page.locator('.system-component').count(),7);assert.equal(await page.locator('.system-detail a').count(),18)}
        await geometry(page,390);assert.deepEqual(errors,[])
        results.cells.push({mode,passed:true});await context.close()
      }
      const scopeContext=await browser.newContext()
      await scopeContext.route('https://www.youtube-nocookie.com/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html>'}))
      const scopePage=await scopeContext.newPage()
      await scopePage.goto(`${base}/systems/manual-ro-vortex`,{waitUntil:'networkidle'})
      await scopePage.locator('.system-check input').first().check()
      for(const path of ['other-system','revision-fixture']) {
        await scopePage.goto(`${base}/systems/${path}`,{waitUntil:'networkidle'})
        assert.equal(await scopePage.locator('.system-check input').first().isChecked(),false,'state isolated by slug and revision')
        assert.equal(await scopePage.locator('[data-component-callout]').count(),path==='revision-fixture'?1:0,'callout scoped to demo slug')
      }
      await scopePage.goto(`${base}/systems/manual-ro-vortex`,{waitUntil:'networkidle'})
      assert.equal(await scopePage.locator('.system-check input').first().isChecked(),true)
      results.cells.push({mode:'slug-revision-isolation',passed:true});await scopeContext.close()
      // Every initial server checkbox is unchecked, even when stored values exist.
      const context=await browser.newContext()
      await context.route('https://www.youtube-nocookie.com/**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html>'}))
      await context.route('**/client.js',route=>route.abort())
      const page=await context.newPage();await page.goto(`${base}/systems/manual-ro-vortex`)
      assert.equal(await page.locator('input[checked]').count(),0);await context.close()
    }
    console.log(JSON.stringify(results,null,2))
    if(process.env.SYSTEM_DETAIL_RESULTS)fs.writeFileSync(process.env.SYSTEM_DETAIL_RESULTS,JSON.stringify(results,null,2)+'\n')
  } finally {await browser.close();if(fixture)await new Promise(resolve=>fixture.server.close(resolve))}
}
main().catch(e=>{console.error(e);process.exitCode=1})
