'use strict'
/* eslint-disable @typescript-eslint/no-require-imports -- Standalone CommonJS QA runner, matching masa-waitlist.cjs. */
// Local rendered JourneyBody fixture only; no database, staging or submissions.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
async function main() {
  const root = process.env.MASA_REPO || path.resolve(__dirname, '../..')
  const built = await require(require.resolve('esbuild', {paths:[root]})).build({absWorkingDir:root, stdin:{contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {JourneyBody} from './app/(landing)/courses/masa-banishima/body';import copy from './content/journey-copy.json';import {SilenceLevels} from './app/(landing)/courses/masa-banishima/_components/SilenceLevels';export const html=renderToStaticMarkup(<JourneyBody silenceLevels={<SilenceLevels/>} copy={copy} checkoutActive={false} offering={{state:'interest',cta:'/courses/masa-banishima/waitlist',datesAnnounced:false,introEveningVisible:false}}/>);`,resolveDir:root,loader:'tsx'}, bundle:true,write:false,platform:'node',format:'cjs',packages:'external',jsx:'automatic',loader:{'.module.css':'empty'},plugins:[{name:'fixture',setup(b){b.onLoad({filter:/_components\/(experience|LandingNav)\.tsx$/},()=>({contents:'export const LandingExperience=()=>null;export const LandingNav=()=>null;',loader:'js'}))}}]})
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
    browser=await require('playwright').chromium.launch(require('/srv/ops/qa/browser-launch.cjs').chromiumLaunchOptions())
    const origin=`http://127.0.0.1:${server.address().port}`
    for(const width of [320,390,1280]) for(const theme of ['light','dark']) {
      const page=await browser.newPage({viewport:{width,height:width===390?844:900},reducedMotion:'reduce',serviceWorkers:'block'})
      await page.route('**/*',r=>new URL(r.request().url()).origin===origin&&r.request().method()==='GET'?r.continue():r.abort())
      await page.goto(origin+route)
      await page.evaluate(t=>document.documentElement.setAttribute('data-'+t,''),theme)
      await page.evaluate(()=>document.fonts.ready)
      await page.locator('.hero-art img').evaluate(img=>img.decode())
      const section=page.locator('#silence-levels')
      const copy=JSON.parse(fs.readFileSync(process.env.MASA_COPY || '/root/kody-queue/t85/copy.json','utf8'))
      assert.equal(await section.locator('h2').textContent(),copy.title)
      assert.equal(await section.locator('.silence-levels-intro').textContent(),copy.intro)
      assert.deepEqual(await section.locator('li strong').allTextContents(),copy.levels.map(l=>l.label))
      assert.deepEqual(await section.locator('li p').allTextContents(),copy.levels.map(l=>l.text))
      assert.equal(await section.locator('a').getAttribute('href'),copy.link.href)
      assert.equal(await section.locator('a').getAttribute('target'),null)
      assert.equal(await section.evaluate(el=>el.previousElementSibling.id),'journey')
      assert.equal(await section.evaluate(el=>el.nextElementSibling.id),'practice')
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
      const box=await section.locator('a').boundingBox()
      assert.ok(box.height>=44&&box.x>=0&&box.x+box.width<=width)
      await section.locator('a').focus()
      assert.equal(await section.locator('a').evaluate(el=>el===document.activeElement),true)
      if(process.env.MASA_SHOTS&&width!==320){
        fs.mkdirSync(process.env.MASA_SHOTS,{recursive:true})
        const bounds=await section.boundingBox()
        await page.screenshot({path:path.join(process.env.MASA_SHOTS,`silence-levels-${width}-${theme}.png`),fullPage:true,clip:{x:0,y:bounds.y-70,width,height:bounds.height+140}})
      }
      await page.close()
    }
    console.log('PASS silence levels: exact approved copy/order, neighbors, href, same-tab, keyboard focus, 44px target and no overflow at 320/390/1280 in light/dark; local fixture only')
  } finally {await browser?.close();await new Promise(r=>server.close(r))}
}
main().catch(e=>{console.error(e);process.exitCode=1})
