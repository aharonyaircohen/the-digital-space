'use strict'
const assert = require('node:assert/strict')
const {chromium} = require('/srv/ops/qa/node_modules/playwright')
const {chromiumLaunchOptions} = require('./browser-launch.cjs')
const {chronicDehydrationCopy: copy} = require('../../site/chronic-dehydration-draft-copy.ts')
const base = process.env.QA_BASE_URL
const out = process.env.QA_SHOTS_DIR
if (!base || !out || new URL(base).hostname !== '127.0.0.1') throw Error('Explicit local fixture URL and screenshot directory required')
async function geometry(page) {
 assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'horizontal overflow')
 const lines = await page.locator('.waitlist-card h1').evaluate(el => {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), rows = new Map()
  while (walker.nextNode()) {
   const node = walker.currentNode
   for (let i = 0; i < node.length; i++) {
    const range = document.createRange(); range.setStart(node, i); range.setEnd(node, i + 1)
    const rect = range.getBoundingClientRect()
    if (rect.width) rows.set(rect.top, (rows.get(rect.top) || '') + node.textContent[i])
   }
  }
  return [...rows.values()]
 })
 assert.ok(lines.every(line => !line.trimEnd().endsWith('-')), JSON.stringify(lines))
 return lines
}
;(async () => {
 const browser = await chromium.launch(chromiumLaunchOptions())
 try {
  for (const width of [360,390,430,1280]) for (const theme of ['light','dark']) {
   const context = await browser.newContext({viewport:{width,height:900},colorScheme:theme,reducedMotion:'reduce',serviceWorkers:'block'})
   await context.addCookies([{name:'tdspace-theme',value:theme,url:base}])
   await context.addInitScript(mode => localStorage.setItem('tdspace-preview-theme', mode), theme)
   let submits = 0
   await context.route('**/*', route => {
    const request = route.request()
    if (new URL(request.url()).origin !== base) return route.abort()
    if (request.method() === 'GET') return route.continue()
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/courses/mayim-marvim/waitlist/submit') {
     submits++; return route.fulfill({status:200,contentType:'application/json',body:'{"ok":true}'})
    }
    return route.abort()
   })
   const page = await context.newPage()
   await page.goto(base+'/courses/mayim-marvim/waitlist?sent=1',{waitUntil:'networkidle',timeout:60000})
   await page.evaluate(() => document.fonts.ready)
   assert.equal(await page.locator('.waitlist-card h1').innerText(), copy['waitlist.headline'])
   assert.equal(await page.locator('.waitlist-card > p').nth(1).innerText(),copy['waitlist.description'])
   assert.equal(await page.locator('input[name=email]').count(),1)
   const lines = await geometry(page)
   assert.ok(await page.locator('h1').evaluate(el => parseFloat(getComputedStyle(el).fontSize) >= 20))
   if ([390,1280].includes(width)) await page.screenshot({path:`${out}/waitlist-${width}-${theme}.png`,fullPage:true})
   await page.waitForFunction(() => {const form=document.querySelector('.waitlist-form');return form && Object.keys(form).some(key=>key.startsWith('__reactProps'))})
   await page.locator('input[name=fullName]').fill('Local Fixture')
   await page.locator('input[name=email]').fill('water@example.invalid')
   await page.getByRole('button',{name:copy['waitlist.cta'],exact:true}).click()
   const confirmation = page.getByRole('heading',{level:2,name:copy['waitlist.confirmation'],exact:true})
   await confirmation.waitFor()
   assert.equal(submits,1)
   assert.equal(await confirmation.evaluate(el => document.activeElement === el),true)
   assert.equal(await confirmation.evaluate(el => getComputedStyle(el).fontSize),'18px')
   assert.equal(await confirmation.evaluate(el => getComputedStyle(el).lineHeight),'31.5px')
   assert.equal(await page.locator('.waitlist-card > p').nth(1).innerText(),copy['waitlist.description'].split('. ')[0]+'.')
   assert.equal(await page.locator('input[name=email]').count(),0)
   await geometry(page)
   if ([390,1280].includes(width)) {
    await page.screenshot({path:`${out}/confirmation-${width}-${theme}.png`,fullPage:true})
    await page.goto(base+'/courses',{waitUntil:'networkidle',timeout:60000})
    assert.ok((await page.locator('main').innerText()).includes(copy['card.description']))
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({path:`${out}/catalog-${width}-${theme}.png`,fullPage:true})
   }
   console.log(`PASS ${width} ${theme}: ${lines.length} headline lines, no trailing hyphen/overflow, mocked POST, confirmation focus and size`)
   await context.close()
  }
 } finally {await browser.close()}
})().catch(error => {console.error(error);process.exitCode=1})
