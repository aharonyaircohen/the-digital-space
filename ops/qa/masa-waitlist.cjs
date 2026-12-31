'use strict'
// Local rendered JourneyBody fixture only; no database, staging or submissions.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
async function main() {
  const root = process.env.MASA_REPO || path.resolve(__dirname, '../..')
  const built = await require('esbuild').build({absWorkingDir:root, stdin:{contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {JourneyBody} from './app/(landing)/courses/masa-banishima/body';import copy from './content/journey-copy.json';export const html=renderToStaticMarkup(<JourneyBody copy={copy} checkoutActive={false} offering={{state:'interest',cta:'/courses/masa-banishima/waitlist',datesAnnounced:false,introEveningVisible:false}}/>);`,resolveDir:root,loader:'tsx'}, bundle:true,write:false,platform:'node',format:'cjs',packages:'external',jsx:'automatic',loader:{'.module.css':'empty'},plugins:[{name:'fixture',setup(b){b.onLoad({filter:/_components\/(experience|LandingNav)\.tsx$/},()=>({contents:'export const LandingExperience=()=>null;export const LandingNav=()=>null;',loader:'js'}))}}]})
  const mod={exports:{}}
  const {createRequire}=require('node:module')
  new Function('module','exports','require',built.outputFiles[0].text)(mod,mod.exports,createRequire(path.join(root,'package.json')))
  const css=['app/tokens.css','public/courses/masa-banishima/design.css'].map(p=>fs.readFileSync(path.join(root,p),'utf8')).join('\n')
  const route='/courses/masa-banishima'
  const server=http.createServer((req,res)=>{
    const asset=/^\/courses\/masa-banishima\/(hero\.webp|mark\.svg|fonts\/journey-(?:sans|serif)(?:-latin)?\.woff2)$/.exec(req.url)
    if(asset){res.end(fs.readFileSync(path.join(root,'public/courses/masa-banishima',asset[1])));return}
    res.setHeader('Content-Type','text/html; charset=utf-8')
    if(req.url===route+'/waitlist'){res.end('<html dir="rtl"><body><a href="'+route+'">Back</a><p>Local navigation sentinel; destination page is not under test.</p></body></html>');return}
    res.end(`<html lang="he" dir="rtl"><head><style>${css}</style></head><body>${mod.exports.html}</body></html>`)
  })
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  let browser
  try {
    browser=await require('playwright').chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
    const origin=`http://127.0.0.1:${server.address().port}`
    for(const width of [320,390,1280]) for(const theme of ['light','dark']) {
      const page=await browser.newPage({viewport:{width,height:width===390?844:900},reducedMotion:'reduce',serviceWorkers:'block'})
      await page.route('**/*',r=>new URL(r.request().url()).origin===origin&&r.request().method()==='GET'?r.continue():r.abort())
      await page.goto(origin+route)
      await page.evaluate(t=>document.documentElement.setAttribute('data-'+t,''),theme)
      await page.evaluate(()=>document.fonts.ready)
      await page.locator('.hero-art img').evaluate(img=>img.decode())
      const links=page.locator('a[aria-describedby$="waitlist-note"]')
      assert.equal(await links.count(),2)
      const labels=await links.allTextContents()
      assert.equal(labels[0],labels[1])
      assert.equal(await page.locator('.cta-price,.save-spot-with-price').count(),0)
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
      for(const link of await links.all()) {
        const box=await link.boundingBox()
        assert.ok(box.height>=52&&box.width>=44&&box.x>=0&&box.x+box.width<=width,JSON.stringify({width,theme,box}))
        assert.equal(await link.getAttribute('href'),route+'/waitlist')
      }
      await page.locator('#faq details').last().locator('summary').click()
      assert.ok((await page.locator('#faq details').last().textContent()).includes(await page.locator('#details .badge').textContent()))
      if(process.env.MASA_SHOTS&&width!==320){fs.mkdirSync(process.env.MASA_SHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.MASA_SHOTS,`waitlist-${width}-${theme}.png`),fullPage:true})}
      for(const selector of ['.hero a[aria-describedby]','#details a[aria-describedby]']) {
        await page.locator(selector).focus()
        assert.equal(await page.locator(selector).evaluate(el=>el===document.activeElement),true)
        await page.keyboard.press('Enter')
        await page.waitForURL(origin+route+'/waitlist')
        await page.goBack()
      }
      await page.close()
    }
    console.log('PASS local JourneyBody: 320/390/1280, both themes, matching described CTAs, FAQ, targets, overflow, keyboard navigation; destination sentinel only')
  } finally {await browser?.close();await new Promise(r=>server.close(r))}
}
main().catch(e=>{console.error(e);process.exitCode=1})
