'use strict'
const {test,expect}=require('playwright/test')
const fs=require('node:fs')
const path=require('node:path')
const {parseCssRgb,compositeRgb,relativeLuminance}=require('./visual-baseline.cjs')
const urls=['https://www.facebook.com/share/v/1BgDN6cGSn/','https://youtu.be/cLZEEOZlTzo']
const contrast=(a,b)=>{const [low,high]=[relativeLuminance(a),relativeLuminance(b)].sort((x,y)=>x-y);return (high+.05)/(low+.05)}
async function prepare(context,theme,baseURL){
  await context.addInitScript(mode=>localStorage.setItem('tdspace-preview-theme',mode),theme)
  await context.route('**/*',route=>new URL(route.request().url()).origin===baseURL ? route.continue() : route.abort())
}
for(const width of [390,1280,320,768])for(const theme of ['light','dark'])test(`Lesson 20 resources ${width} ${theme}`,async({browser,baseURL})=>{
  const context=await browser.newContext({viewport:{width,height:width===1280?800:844},colorScheme:theme,reducedMotion:'reduce'})
  try{
    await prepare(context,theme,baseURL)
    const page=await context.newPage()
    await page.goto('/learn/4/20'.replace(/^/,baseURL),{waitUntil:'networkidle'})
    await page.evaluate(()=>document.fonts.ready)
    await expect(page.locator('html')).toHaveAttribute(`data-${theme}`,'')
    expect(await page.evaluate(()=>document.fonts.check('400 17px JourneySans','תוכן'))).toBe(true)
    await expect(page.getByRole('heading',{name:await page.locator('h1').innerText(),exact:true})).toHaveCount(1)
    const nav=page.locator('[data-lesson-navigation]')
    await expect(nav.getByText('השיעור הבא',{exact:true})).toHaveCount(0)
    await expect(nav.locator('button:disabled')).toHaveCount(0)
    expect(await nav.innerText()).not.toMatch(/[A-Za-z]/)
    const resources=page.locator('[data-lesson-resources]')
    await expect(resources).toHaveCount(1)
    const cards=resources.locator('a')
    await expect(cards).toHaveCount(2)
    await expect(page.getByText('האם זיקנה היא מחלה',{exact:true})).toHaveCount(1)
    for(let i=0;i<urls.length;i++){
      const a=cards.nth(i)
      await expect(a).toHaveAttribute('href',urls[i]);await expect(a).toHaveAttribute('target','_blank');await expect(a).toHaveAttribute('rel','noopener noreferrer')
      await expect(a.locator('[data-resource-title]')).toHaveText(i?'YouTube':'Facebook')
      await expect(a.locator('bdi')).toHaveAttribute('dir','ltr')
      await expect(a.locator('svg')).toHaveAttribute('aria-hidden','true')
    }
    expect(await page.locator('[data-lesson-body]').innerText()).not.toMatch(/https?:\/\//)
    const geometry=await resources.evaluate(list=>{
      const inspect=el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);const backgrounds=[];for(let p=el;p;p=p.parentElement)backgrounds.push(getComputedStyle(p).backgroundColor);return {x:r.x,y:r.y,w:r.width,h:r.height,color:s.color,backgrounds}}
      return {cards:[...list.querySelectorAll('a')].map(inspect),labels:[...list.querySelectorAll('[data-resource-title],[data-resource-domain]')].map(inspect),overflow:document.documentElement.scrollWidth>innerWidth+1,clipped:[...list.querySelectorAll('*')].some(el=>el.scrollWidth>el.clientWidth+1),dir:document.documentElement.dir}
    })
    expect(geometry.overflow).toBe(false);expect(geometry.clipped).toBe(false);expect(geometry.dir).toBe('rtl')
    expect(geometry.cards[1].y).toBeGreaterThan(geometry.cards[0].y+geometry.cards[0].h)
    for(const card of geometry.cards){expect(card.w).toBeGreaterThanOrEqual(44);expect(card.h).toBeGreaterThanOrEqual(44)}
    for(const label of geometry.labels){let bg={r:255,g:255,b:255,a:1};for(const color of label.backgrounds.reverse())bg=compositeRgb(parseCssRgb(color),bg);expect(contrast(compositeRgb(parseCssRgb(label.color),bg),bg)).toBeGreaterThanOrEqual(4.5)}
    await cards.first().focus();await page.keyboard.press('Tab');await page.keyboard.press('Shift+Tab')
    const focus=await cards.first().evaluate(el=>({visible:el.matches(':focus-visible'),width:parseFloat(getComputedStyle(el).outlineWidth)}))
    expect(focus.visible).toBe(true);expect(focus.width).toBeGreaterThanOrEqual(3)
    if(process.env.LESSON_LINK_SHOTS&&[390,1280].includes(width)){
      fs.mkdirSync(process.env.LESSON_LINK_SHOTS,{recursive:true})
      await cards.first().blur();await page.evaluate(()=>window.scrollTo(0,0))
      await page.screenshot({path:path.join(process.env.LESSON_LINK_SHOTS,`lesson20-${width}-${theme}.png`)})
      fs.writeFileSync(path.join(process.env.LESSON_LINK_SHOTS,`lesson20-${width}-${theme}.json`),JSON.stringify({synthetic:true,width,theme,...geometry},null,2))
    }
    for(let i=0;i<urls.length;i++){
      await context.route(urls[i],route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Inert resource</title>'}))
      const opened=context.waitForEvent('page');await cards.nth(i).focus();await page.keyboard.press('Enter')
      const popup=await opened;await popup.waitForLoadState();expect(await popup.evaluate(()=>window.opener===null)).toBe(true);expect(await popup.evaluate(()=>document.referrer)).toBe('');await popup.close()
    }
    await expect(page.locator('[data-lesson-navigation] a[href="/learn/4?lesson=19"]')).toBeVisible()
    await page.goto(baseURL+'/learn/4/20?first=1',{waitUntil:'networkidle'})
    await expect(nav.getByText('השיעור הקודם',{exact:true})).toHaveCount(0)
    await expect(nav.getByRole('link',{name:'השיעור הבא',exact:true})).toBeVisible()
    await expect(nav.locator('button:disabled')).toHaveCount(0)
  }finally{await context.close()}
})
test('safe inline and internal links preserve native navigation; unsafe lesson links are noninteractive',async({browser,baseURL})=>{
  const context=await browser.newContext()
  try{
    await prepare(context,'light',baseURL)
    const page=await context.newPage();await page.goto(baseURL+'/learn/4/20?policy=1')
    for(let i=0;i<4;i++){const text=page.getByText(`Blocked ${i}`,{exact:true});await expect(text).toBeVisible();expect(await text.evaluate(el=>!!el.closest('a'))).toBe(false)}
    const external=page.getByRole('link',{name:'External observation'})
    await expect(external).toHaveAttribute('target','_blank');await expect(external).toHaveAttribute('rel','noopener noreferrer')
    let headers
    await context.route('https://resource.example.invalid/observed',route=>{headers=route.request().headers();return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Observed</title>'})})
    const opened=context.waitForEvent('page');await external.click();const popup=await opened;await popup.waitForLoadState();expect(headers.referer).toBeUndefined();expect(await popup.evaluate(()=>window.opener)).toBe(null);await popup.close()
    const internal=page.getByRole('link',{name:'Internal destination'})
    await expect(internal).not.toHaveAttribute('target');const pages=context.pages().length;await internal.click();await expect(page).toHaveURL(baseURL+'/learn/4/20#internal');expect(context.pages()).toHaveLength(pages)
  }finally{await context.close()}
})
