'use strict'
/* eslint-disable @typescript-eslint/no-require-imports */
// Local fixtures render the real client component and canonical production CSS.
const {createServer} = require('node:http')
const {readFileSync, mkdirSync, writeFileSync} = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const {createRequire} = require('node:module')
const {build} = require('esbuild')
const qaRequire = createRequire('/srv/ops/qa/package.json')
const {chromium} = qaRequire('playwright')
async function main() {
  const root = path.resolve(__dirname, '..')
  const output = path.resolve(process.env.ARTICLE_IMAGE_EVIDENCE || path.join(root, '../image-evidence'))
  mkdirSync(output, {recursive: true})
  const built = await build({stdin: {resolveDir: root, loader: 'tsx', contents: `
    import React, {useState} from 'react'; import {createRoot} from 'react-dom/client';
    import {ArticleImage} from './site/article-image';
    function Fixture(){const [src,setSrc]=useState('/image.svg');return <main className="site-wrap">
      <button onClick={()=>setSrc('/missing.png')}>Error</button><button onClick={()=>setSrc('/image.svg?recovered')}>Recover</button>
      <article className="site-card site-article-card"><div className="site-card-photo"><ArticleImage src={src} variant="compact"/></div><div className="site-card-content"><h3>מאמרים</h3></div></article>
      <ArticleImage src={src} variant="hero"/></main>};createRoot(document.getElementById('root')).render(<Fixture/>);`}, bundle: true, write: false, platform: 'browser', jsx: 'automatic', define: {'process.env.NODE_ENV': '"production"'}})
  const css = ['app/tokens.css','site/site.css','site/articles.css','site/article-image.css'].map(p => readFileSync(path.join(root,p),'utf8')).join('\n')
  const image = '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450"><rect width="800" height="450" fill="#395c4d"/><circle cx="400" cy="225" r="100" fill="#f1b875"/></svg>'
  const server = createServer((req,res) => {
    if(req.url.startsWith('/image.svg')) {res.setHeader('Content-Type','image/svg+xml'); return res.end(image)}
    if(req.url === '/missing.png') {res.writeHead(404); return res.end()}
    if(req.url === '/app.js') {res.setHeader('Content-Type','application/javascript');return res.end(built.outputFiles[0].text)}
    if(req.url === '/style.css') {res.setHeader('Content-Type','text/css');return res.end(css)}
    if(/^\/courses\/masa-banishima\/fonts\/[a-z-]+\.woff2$/.test(req.url)) {try {res.setHeader('Content-Type','font/woff2');return res.end(readFileSync(path.join(root,'public',req.url)))} catch {res.writeHead(404);return res.end()}}
    res.setHeader('Content-Type','text/html');res.end('<!doctype html><html lang="he" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root" class="site-content"></div><script src="/app.js"></script></html>')
  })
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
  const origin = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({headless:true, executablePath: process.env.CHROMIUM_PATH || '/usr/bin/google-chrome', args:['--no-sandbox','--disable-dev-shm-usage']})
  const results=[]
  try {for(const width of [390,1280]) for(const theme of ['light','dark']) {
    const context = await browser.newContext({viewport:{width,height:width===390?844:900},colorScheme:theme})
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    const page = await context.newPage()
    await page.addInitScript(theme=>document.addEventListener('DOMContentLoaded',()=>document.documentElement.setAttribute('data-'+theme,'')),theme)
    const response = await page.goto(origin)
    await page.locator('.article-image').first().waitFor()
    await page.evaluate(async()=>{await document.fonts.load('500 20px JourneySerif','מאמרים');await document.fonts.load('400 16px JourneySans','Recover');await document.fonts.ready; if(!document.fonts.check('500 20px JourneySerif','מאמרים')) throw new Error('Hebrew font unavailable')})
    for(const state of ['ready','error','recovered']) {
      if(state==='error') await page.getByText('Error',{exact:true}).click()
      if(state==='recovered') await page.getByText('Recover',{exact:true}).click()
      await page.waitForFunction(error=>[...document.querySelectorAll('.article-image')].length===2 && [...document.querySelectorAll('.article-image')].every(e=>error ? e.dataset.imageState==='error' && !e.querySelector('img') : e.querySelector('img')?.naturalWidth>0),state==='error')
      const measurements=await page.evaluate(()=>({rtl:document.documentElement.dir,theme:document.documentElement.hasAttribute('data-dark')?'dark':'light',overflow:document.documentElement.scrollWidth>innerWidth,frames:[...document.querySelectorAll('.article-image')].map(e=>{const r=e.getBoundingClientRect();return {width:r.width,height:r.height,state:e.dataset.imageState,display:getComputedStyle(e).display,overflow:getComputedStyle(e).overflow,background:getComputedStyle(e).backgroundColor,color:getComputedStyle(e).color,fallback:e.querySelector('svg')?{width:e.querySelector('svg').getBoundingClientRect().width,height:e.querySelector('svg').getBoundingClientRect().height,hidden:e.querySelector('svg').getAttribute('aria-hidden'),stroke:getComputedStyle(e.querySelector('svg')).stroke}:null,fit:e.querySelector('img')&&getComputedStyle(e.querySelector('img')).objectFit}})}))
      assert.equal(measurements.rtl,'rtl');assert.equal(measurements.theme,theme);assert.equal(measurements.overflow,false)
      assert.equal(measurements.frames[0].width,96);assert.equal(measurements.frames[0].height,72)
      assert.ok(Math.abs(measurements.frames[1].width/measurements.frames[1].height-16/9)<0.02)
      for(const frame of measurements.frames) {
        assert.equal(frame.display,'flex');assert.equal(frame.overflow,'hidden')
        assert.notEqual(frame.background,'rgba(0, 0, 0, 0)')
        if(state==='error') assert.deepEqual(frame.fallback,{width:48,height:48,hidden:'true',stroke:frame.color})
        else assert.equal(frame.fallback,null)
      }
      if(state!=='error') {assert.equal(measurements.frames[0].fit,'cover');assert.equal(measurements.frames[1].fit,'contain')}
      const screenshot=`${width}-${theme}-${state}.png`
      await page.screenshot({path:path.join(output,screenshot),fullPage:true})
      results.push({width,theme,state,status:response.status(),fixture:true,screenshot,...measurements})
    }
    await context.close()
  }} finally {await browser.close();await new Promise(resolve=>server.close(resolve))}
  writeFileSync(path.join(output,'results.json'),JSON.stringify(results,null,2))
  console.log(`PASS ${results.length}/12 local RTL browser image states; evidence ${output}`)
}
main().catch(error=>{console.error(error);process.exitCode=1})
