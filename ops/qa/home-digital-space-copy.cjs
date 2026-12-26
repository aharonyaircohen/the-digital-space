'use strict'
// Read-only copy contract shared by component tests and the installed browser case.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {approvedOrigin} = require('./approved-site-copy.cjs')
const {captureMaskedScreenshot} = require('./visual-baseline-masking.cjs')

// Self-contained so the exact audit runs in the browser after hydration.
function auditHome(document, fixture, sources) {
  const fail = message => {throw new Error(message)}
  const exact = (selector, id) => {
    const nodes = document.querySelectorAll(selector)
    if (nodes.length !== 1 || nodes[0].textContent !== fixture[id]) fail('exact approved leaf: ' + id)
  }
  const mapped = {
    T: '.site-hero h1', S1: '.site-hero-copy > p',
    H4: '#explore h2', S2: '#explore .home-canonical-sentence:nth-child(1) p',
    S3: '#explore .home-canonical-sentence:nth-child(2) p', S5: '#explore .home-canonical-sentence:nth-child(3) p',
    ...(document.querySelector('#catalog') ? {H2: '#catalog .site-section-heading h2'} : {}),
  }
  for (const [id, selector] of Object.entries(mapped)) exact(selector, id)
  const heroHeading=document.getElementById(document.querySelector('.site-hero')?.getAttribute('aria-labelledby'))
  if (!heroHeading || heroHeading.textContent !== fixture.T) fail('approved hero accessible heading')
  if (document.querySelectorAll('main').length !== 1 || document.querySelectorAll('h1').length !== 1) fail('heading landmarks')
  if (document.querySelector('.site-hero-note,.site-hero .site-eyebrow')) fail('superseded hero copy')
  const order = [...document.querySelector('main').children].map(node => node.id)
  const required = ['space',...(document.querySelector('#catalog')?['catalog']:[]),...(document.querySelector('#latest-articles')?['latest-articles']:[]),'explore']
  if (JSON.stringify(order) !== JSON.stringify(required)) fail('section order')
  const approved = new Set(Object.values(fixture)), introduced = []
  const publicAttributes = ['aria-label','aria-description','title','alt','placeholder','value']
  const owned = document.querySelectorAll('.home-canonical-section,.site-hero h1,.site-hero-copy > p,#catalog .site-section-heading')
  for (const root of owned) {
    const walker = document.createTreeWalker(root, 4)
    for (let node; (node = walker.nextNode());) if (node.textContent.trim()) {
      if (!approved.has(node.textContent)) fail('unapproved new text node')
      introduced.push({kind:'text',value:node.textContent})
    }
    for (const node of [root, ...root.querySelectorAll('*')]) {
      for (const attr of publicAttributes) if (node.hasAttribute(attr) && node.getAttribute(attr)) {
        if (!approved.has(node.getAttribute(attr))) fail('unapproved new accessible copy: ' + attr)
        introduced.push({kind:attr,value:node.getAttribute(attr)})
      }
      if (node.hasAttribute('aria-labelledby')) {
        const heading = document.getElementById(node.getAttribute('aria-labelledby'))
        if (!heading || !root.contains(heading) || !approved.has(heading.textContent)) fail('visible approved accessible heading')
      }
    }
  }
  if (sources) {
    const courses=[...document.querySelectorAll('#catalog .site-card h3 a')]
    const articles=[...document.querySelectorAll('#latest-articles .site-card')]
    if(courses.length!==Math.min(sources.catalog.length,2) || articles.length!==Math.min(sources.articles.length,3))fail('source caps')
    courses.forEach((node,i)=>{
      if(node.closest('article').querySelector('.site-course-status')?.textContent!==sources.catalog[i].statusLabel)fail('source course status')
      if(node.textContent!==sources.catalog[i].title || node.getAttribute('href')!==sources.catalog[i].href)fail('source course title/destination')
    })
    articles.forEach((node,i)=>{
      if(node.querySelector('h3').textContent!==sources.articles[i].title || node.querySelector('a').getAttribute('href')!=='/articles/'+sources.articles[i].sourceId)fail('source article title/destination')
    })
    const labels=new Set(['לקורסים במרחב','הקורסים שלי','מאמרים','לקריאה','↗'])
    const titles=new Set([...sources.catalog.map(entry=>entry.title),...sources.articles.map(article=>article.title)])
    const walker=document.createTreeWalker(document.querySelector('main'),4)
    for(let node;(node=walker.nextNode());){
      const text=node.textContent
      if(!text.trim())continue
      const heading=node.parentElement.closest('h3')
      if(node.parentElement.matches('.site-course-status')&&sources.catalog.slice(0,2).some(entry=>text===entry.statusLabel))continue
      if(approved.has(text)||labels.has(text)||titles.has(text)||heading&&titles.has(heading.textContent)||node.parentElement.closest('.site-image-credit'))continue
      fail('unapproved public text outside source bindings')
    }
    for(const node of document.querySelectorAll('main *'))for(const attr of publicAttributes){
      const text=node.getAttribute(attr)
      if(!text)continue
      if(approved.has(text)||labels.has(text)||titles.has(text)||sources.articles.some(article=>text==='לקריאה: '+article.title)||attr==='alt'&&sources.catalog.some(entry=>text===entry.imageAlt))continue
      fail('unapproved public attribute outside source bindings: '+attr)
    }
  }
  if (introduced.length !== Object.keys(mapped).length || new Set(introduced.map(node => node.value)).size !== Object.keys(mapped).length) fail('approved cardinality')
  for (const id of ['L','H1','H3','H5','P1','P2','P3','S4','S6','S7']) {
    if ([...document.querySelectorAll('main h1,main h2,main h3,main p')].some(node=>node.textContent === fixture[id])) fail('omitted canonical ID: '+id)
  }
  if (document.querySelectorAll('.site-hero .site-actions a').length !== 1) fail('one hero CTA')
  const banned = /[\u2013\u2014]|\u05d1\u05e2\u05d9\u05d4|\u05de\u05e8\u05d7\u05d1\s+\u05d1\u05d8\u05d5\u05d7/u
  const all = [], walker = document.createTreeWalker(document.body, 4)
  for (let node; (node = walker.nextNode());) if (!node.parentElement.closest('script,style')) all.push(node.textContent)
  if (banned.test(all.join(' ').replace(/\s+/gu,' '))) fail('banned aggregate public text')
  for (const node of document.querySelectorAll('body *:not(script):not(style)')) {
    for (const attr of publicAttributes) if (node.hasAttribute(attr) && banned.test(node.getAttribute(attr))) fail('banned public attribute: ' + attr)
    if (document.defaultView?.getComputedStyle && typeof document.defaultView.innerWidth === 'number' && document.defaultView.navigator?.userAgent?.includes('Chrome')) {
      for (const pseudo of ['::before','::after']) {
        const text = document.defaultView.getComputedStyle(node,pseudo).content
        if (!text || ['none','normal','""','\'\''].includes(text)) continue
        const value = text.replace(/^["']|["']$/g,'')
        if (banned.test(value) || node.closest('.home-canonical-section') && !approved.has(value)) fail('unapproved generated public copy')
      }
    }
  }
  return {introduced, order}
}

// Exhaustive per-node unchanged baseline, by semantic region and structural slot.
function preservedSlots(document) {
  const attrs = ['aria-label','aria-description','title','alt','placeholder','value','href','src','action','method','name','type']
  const slots = []
  const regions = [...document.querySelectorAll('[data-site-header],[data-site-footer],main > section')]
  const shell=document.body.cloneNode(true)
  for(const node of shell.querySelectorAll('[data-site-header],[data-site-footer],main > section,link[rel=preload]'))node.remove()
  shell.id='preserved-shell';regions.push(shell)
  for (const region of regions) {
    if (region.classList.contains('home-canonical-section')) continue
    const name = region.id || (region.hasAttribute('data-site-footer') ? 'footer' : 'header')
    const copy = region.cloneNode(true)
    if (name === 'space') {copy.removeAttribute('aria-labelledby');for (const node of copy.querySelectorAll('h1,.site-hero-copy > p')) node.remove()}
    if (name === 'explore') copy.querySelector('.site-section-heading')?.remove()
    const visit = (node, slot) => {
      if (['STYLE','SCRIPT'].includes(node.tagName)) return
      if (node.nodeType === 3) {if (node.textContent.trim()) slots.push([name,slot,'text',node.textContent]);return}
      if (node.nodeType !== 1) return
      for (const attr of attrs) if (node.hasAttribute(attr)) slots.push([name,slot,attr,node.getAttribute(attr)])
      for(const attr of ['aria-labelledby','aria-describedby']) if(node.hasAttribute(attr)) {
        const value=node.getAttribute(attr).split(/\s+/).map(id=>document.getElementById(id)?.textContent || id).join(' ')
        slots.push([name,slot,attr,value])
      }
      let i=0
      for (const child of node.childNodes) if (!['STYLE','SCRIPT'].includes(child.tagName)) visit(child,slot+'/'+i++)
    }
    const start=slots.length
    visit(copy,'')
    if(name==='preserved-shell')for(let i=start;i<slots.length;i++)slots[i][1]='slot-'+(i-start)
  }
  return slots
}
async function runHomeDigitalSpace({browser, baseUrl, outDir, root, baseline}) {
  const base = approvedOrigin(baseUrl)
  const fixture = JSON.parse(fs.readFileSync(path.join(root,'tests/fixtures/home-digital-space-approved.json'),'utf8'))
  fs.mkdirSync(outDir,{recursive:true})
  const cells=[]
  for (const width of [390,1280]) for (const theme of ['light','dark']) for (const viewer of ['guest','learner']) {
    const context=await browser.newContext({viewport:{width,height:width===390?844:900},colorScheme:theme,reducedMotion:'reduce',serviceWorkers:'block'})
    try {
      await context.addInitScript(mode=>{localStorage.setItem('tdspace-preview-theme',mode);document.cookie='tdspace-theme='+mode+'; path=/'},theme)
      await context.route('**/*',route=>{
        const req=route.request(),url=new URL(req.url())
        const image=req.resourceType()==='image' && url.protocol==='https:' && ['images.unsplash.com','images.pexels.com'].includes(url.hostname)
        return ['GET','HEAD','OPTIONS'].includes(req.method()) && (url.origin===base||image)?route.continue():route.abort()
      })
      const page=await context.newPage()
      const errors=[];page.on('pageerror',error=>errors.push(error.message));page.on('console',message=>{if(message.type()==='error')errors.push(message.text())})
      const bandRoles=()=>[...document.querySelectorAll('#explore .site-card,#catalog .site-card,#latest-articles .site-card,#explore .site-domain-pill')].map(node=>{
        const style=getComputedStyle(node);return {background:style.backgroundColor,color:style.color,teal:style.getPropertyValue('--teal-text'),sapphire:style.getPropertyValue('--sapphire-text')}
      })
      let originalRoles
      if(baseline){
        await page.goto(base+'/baseline?viewer='+viewer,{waitUntil:'networkidle'});await page.waitForSelector('html[data-hydrated=true]');originalRoles=await page.evaluate(bandRoles)
        await page.evaluate(async()=>{await document.fonts.ready;for(const img of document.images)img.loading='eager';await Promise.allSettled([...document.images].map(img=>img.decode()))})
        fs.mkdirSync(path.join(outDir,'historical-before'),{recursive:true})
        fs.writeFileSync(path.join(outDir,'historical-before',viewer+'-'+width+'-'+theme+'.png'),(await captureMaskedScreenshot(page,{fullPage:true})).bytes)
        errors.length=0
      }
      const response=await page.goto(base+'/?viewer='+viewer,{waitUntil:'networkidle'})
      assert.equal(response.status(),200)
      await page.waitForSelector('html[data-hydrated=true]')
      await page.evaluate(async()=>{
        await document.fonts.ready
        for(const img of document.images){if(img.loading==='lazy')img.loading='eager'}
        await Promise.allSettled([...document.images].map(img=>img.decode()))
      })
      void originalRoles
      const sources=await page.evaluate(()=>JSON.parse(document.getElementById('home-props').textContent).sources)
      const audit=await page.evaluate(({source,fixture,sources})=>(0,eval)('('+source+')')(document,fixture,sources),{source:auditHome.toString(),fixture,sources})
      if(baseline)assert.deepEqual((await page.evaluate(source=>(0,eval)('('+source+')')(document),preservedSlots.toString())).filter(s=>['header','footer','preserved-shell'].includes(s[0])),baseline[viewer].filter(s=>['header','footer','preserved-shell'].includes(s[0])))
      assert.equal(await page.locator('.site-hero .site-actions a').first().getAttribute('href'),viewer==='learner'?'/learn':'/courses')
      const measure=()=>{
        const root=document.documentElement
        const violations=[]
        for(const el of document.querySelectorAll('main *')){
          const box=el.getBoundingClientRect(),style=getComputedStyle(el)
          if(style.display==='none'||style.visibility==='hidden'||!box.width||!box.height||el.closest('.site-hero-orbit,.site-honeypot')||el.classList.contains('site-hero-image'))continue
          if(box.left < -1 || box.right > innerWidth+1)violations.push(el.tagName+'.'+el.className)
          for(const node of el.childNodes)if(node.nodeType===3&&node.textContent.trim()){
            const range=document.createRange();range.selectNodeContents(node)
            for(const r of range.getClientRects()) {
              if(r.left < -1||r.right > innerWidth+1)violations.push('text:'+el.tagName)
              for(let ancestor=el;ancestor;ancestor=ancestor.parentElement){
                const clip=getComputedStyle(ancestor),bounds=ancestor.getBoundingClientRect()
                if(['hidden','clip','auto','scroll'].includes(clip.overflowX)&&(r.left < bounds.left-1 || r.right > bounds.right+1))violations.push('horizontal clipping:'+el.tagName+'.'+el.className+' in '+ancestor.className)
                if(['hidden','clip','auto','scroll'].includes(clip.overflowY)&&(r.top < bounds.top-1 || r.bottom > bounds.bottom+1))violations.push('vertical clipping:'+el.tagName)
              }
            }
          }
        }
        const grid=document.querySelector('.home-canonical-sentences')
        return {rtl:root.dir,overflow:root.scrollWidth>innerWidth,violations,columns:getComputedStyle(grid).gridTemplateColumns,wrap:document.querySelector('#explore .site-wrap').getBoundingClientRect().width,theme:root.hasAttribute('data-dark')?'dark':'light',fonts:document.fonts.status}
      }
      const fold=await page.evaluate(()=>({cta:document.querySelector('.site-hero .site-actions').getBoundingClientRect().bottom,catalog:document.querySelector('#catalog h2').getBoundingClientRect().top}))
      assert.ok(fold.cta < (width===390?700:740),'CTA above fold '+JSON.stringify(fold));assert.ok(fold.catalog < (width===390?844:900),'catalog visible '+JSON.stringify(fold))
      const geometry=await page.evaluate(measure)
      assert.equal(geometry.rtl,'rtl');assert.equal(geometry.overflow,false);assert.deepEqual(geometry.violations,[]);assert.equal(geometry.theme,theme);assert.equal(geometry.fonts,'loaded')
      assert.equal(geometry.wrap,width===390?350:1200)
      // Prove the geometry guard fails when a paragraph is actually cropped.
      const paragraph=page.locator('#explore .home-canonical-sentence p').first()
      const priorStyle=await paragraph.getAttribute('style')
      await paragraph.evaluate(node=>{node.style.height='1px';node.style.overflow='hidden'})
      assert.ok((await page.evaluate(measure)).violations.some(value=>value.startsWith('vertical clipping:')),'vertical clipping mutation fails')
      await paragraph.evaluate((node,style)=>{if(style===null)node.removeAttribute('style');else node.setAttribute('style',style)},priorStyle)
      for(const target of await page.locator('main a[href],main button,main label,[data-site-header] a[href],[data-site-header] button,[data-site-footer] a[href]').all()){
        if(!await target.isVisible())continue
        const box=await target.boundingBox()
        assert.ok(box.width>=44 && box.height>=44,'44px target '+await target.evaluate(node=>node.tagName+'.'+node.className+' '+node.getAttribute('href')+' minH='+getComputedStyle(node).minHeight+' display='+getComputedStyle(node).display)+' '+box.width+'x'+box.height)
      }
      if (width === 390) {
        const trigger = page.locator('#learner-mobile-nav-trigger')
        await trigger.focus();await page.keyboard.press('Enter')
        await page.locator('#learner-mobile-nav').waitFor({state:'visible'})
        await page.keyboard.press('Escape')
        await page.locator('#learner-mobile-nav').waitFor({state:'hidden'})
        assert.equal(await trigger.evaluate(node=>document.activeElement===node),true,'drawer restores keyboard focus')
        await trigger.click()
        const other=theme==='light'?'dark':'light'
        await page.locator('[data-testid="drawer-theme-mode-'+other+'"]').click()
        await page.waitForFunction(mode=>document.documentElement.hasAttribute('data-'+mode),other)
        await page.locator('[data-testid="drawer-theme-mode-'+theme+'"]').click()
        await page.locator('#learner-mobile-nav button[aria-label="סגירת תפריט"]').click()
        await page.locator('#learner-mobile-nav').waitFor({state:'detached'})
      } else {
        const trigger=page.locator('button[aria-haspopup="menu"]').filter({has:page.locator('svg')}).first()
        await trigger.click()
        const other=theme==='light'?'dark':'light'
        await page.locator('#site-theme-menu [data-theme-mode="'+other+'"]').click()
        await page.waitForFunction(mode=>document.documentElement.hasAttribute('data-'+mode),other)
        await trigger.click();await page.locator('#site-theme-menu [data-theme-mode="'+theme+'"]').click()
      }
      assert.equal(await page.evaluate(()=>localStorage.getItem('tdspace-preview-theme')),theme)
      await page.waitForFunction(mode=>document.documentElement.hasAttribute('data-'+mode),theme)
      await page.keyboard.press('Tab')
      assert.ok(await page.evaluate(()=>document.activeElement!==document.body),'keyboard has an actionable target')
      await page.evaluate(()=>{document.activeElement.blur();scrollTo(0,0)})
      const contrast=await page.evaluate(()=>{
        const rgb=value=>(value.match(/[\d.]+/g)||[]).map(Number)
        const lum=values=>values.slice(0,3).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4}).reduce((a,v,i)=>a+v*[.2126,.7152,.0722][i],0)
        return [...document.querySelectorAll('.home-canonical-section h2,.home-canonical-section h3,.home-canonical-section p')].map(node=>{
          let parent=node,bg
          while(parent){bg=rgb(getComputedStyle(parent).backgroundColor);if(bg.length>=3&&(bg.length<4||bg[3]>0))break;parent=parent.parentElement}
          const fg=lum(rgb(getComputedStyle(node).color)),back=lum(bg)
          return {slot:node.tagName,ratio:(Math.max(fg,back)+.05)/(Math.min(fg,back)+.05)}
        })
      })
      for(const sample of contrast)assert.ok(sample.ratio>=4.5,'canonical text contrast '+sample.ratio)
      const control=page.locator('.site-hero .site-actions a').first()
      await page.keyboard.press('Tab');await control.focus()
      const controlContrast=await control.evaluate(node=>{
        const rgb=value=>(value.match(/[\d.]+/g)||[]).map(Number)
        const lum=values=>values.slice(0,3).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4}).reduce((a,v,i)=>a+v*[.2126,.7152,.0722][i],0)
        const ratio=(a,b)=>(Math.max(a,b)+.05)/(Math.min(a,b)+.05)
        const style=getComputedStyle(node)
        // The opaque hero shade covers its theme-dependent fallback canvas.
        const probe=document.createElement('span');node.closest('.site-hero').append(probe)
        const surfaces=['--hero-deep-1','--hero-deep-2','--hero-deep-3'].map(token=>{probe.style.color='var('+token+')';return getComputedStyle(probe).color})
        probe.remove()
        return {focus:Math.min(...surfaces.map(surface=>ratio(lum(rgb(style.outlineColor)),lum(rgb(surface))))),control:ratio(lum(rgb(style.color)),lum(rgb(style.backgroundColor))),outline:parseFloat(style.outlineWidth),focusVisible:node.matches(':focus-visible')}
      })
      assert.equal(controlContrast.focusVisible,true);assert.ok(controlContrast.outline>=2)
      assert.ok(controlContrast.focus>=3 && controlContrast.control>=3,'focus/control contrast '+JSON.stringify(controlContrast))
      await page.evaluate(()=>{document.activeElement.blur();scrollTo(0,0)})
      const stableGeometry=()=>new Promise(resolve=>requestAnimationFrame(()=>resolve([...document.querySelectorAll('main *')].map(node=>{
        const box=node.getBoundingClientRect();return [box.x,box.y,box.width,box.height].map(value=>Math.round(value*100)/100)
      }))))
      const before=await page.evaluate(stableGeometry),after=await page.evaluate(stableGeometry)
      assert.deepEqual(after,before,'full descendant geometry stable before capture')


      const prefix=viewer+'-'+width+'-'+theme
      const shot=await captureMaskedScreenshot(page,{fullPage:true})
      fs.writeFileSync(path.join(outDir,prefix+'.png'),shot.bytes)
      fs.writeFileSync(path.join(outDir,prefix+'-first-viewport.png'),(await captureMaskedScreenshot(page,{fullPage:false})).bytes)
      if(theme==='dark'){await page.locator('#latest-articles').screenshot({path:path.join(outDir,prefix+'-articles-crop.png')})}
      for(const anchor of ['space','catalog','latest-articles','explore']) {
        // Full viewport evidence after scrolling to each actual section; masking remains shared.
        await page.locator('#'+anchor).scrollIntoViewIfNeeded()
        const sectionShot=await captureMaskedScreenshot(page,{fullPage:false})
        fs.writeFileSync(path.join(outDir,prefix+'-'+anchor+'.png'),sectionShot.bytes)
      }
      await page.goto(base+'/?viewer='+viewer+'&fixture=long',{waitUntil:'networkidle'})
      await page.waitForSelector('html[data-hydrated=true]')
      await page.evaluate(()=>document.fonts.ready)
      assert.equal(await page.locator('#catalog .site-card').count(),1)
      assert.equal(await page.locator('#latest-articles .site-card').count(),1)
      assert.equal(await page.locator('#catalog h3').textContent(),'Existing course title '.repeat(16))
      assert.equal(await page.locator('#latest-articles h3').textContent(),'Existing article title '.repeat(16))
      for(const stress of [320,600,601,768,900,901]){
        await page.setViewportSize({width:stress,height:900})
        const result=await page.evaluate(measure)
        assert.equal(result.overflow,false,'stress '+stress);assert.deepEqual(result.violations,[],'stress descendant bounds '+stress);assert.equal(result.columns.split(' ').length,stress<=600?1:3)
      }
      await page.setViewportSize({width:Math.floor(width/2),height:900})
      const zoom=await page.evaluate(measure)
      assert.equal(zoom.overflow,false,'200% equivalent layout viewport');assert.deepEqual(zoom.violations,[],'200% equivalent full title wrapping')
      assert.deepEqual(errors,[],'zero console errors');
      cells.push({sources,errors,fold,viewer,width,theme,geometry,contrast,controlContrast,audit,screenshot:prefix+'.png',masking:shot.masking})
    }finally{await context.close()}
  }
  fs.writeFileSync(path.join(outDir,'home-digital-space-copy.json'),JSON.stringify({source:'local synthetic CMS/auth; real public components',cells},null,2))
  return cells
}
module.exports={auditHome,preservedSlots,runHomeDigitalSpace}
if(require.main===module)(async()=>{
  const root=process.env.SITE_SOURCE||path.resolve(__dirname,'../..')
  assert.ok(process.env.OUT_DIR,'OUT_DIR required')
  const browser=await require('playwright').chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
  try{await runHomeDigitalSpace({browser,baseUrl:process.env.BASE_URL,outDir:process.env.OUT_DIR,root})}finally{await browser.close()}
})().catch(error=>{console.error(error.message);process.exitCode=1})
