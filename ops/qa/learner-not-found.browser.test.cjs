'use strict'
// Renders the real learner route-group 404 boundary against loopback fixtures.
// No database, production origin, network write or message is involved.
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const http=require('node:http')
const {inspectUsability}=require('./visual-pr-gate.cjs')

test('the active learner 404 boundary renders the branded gold CTA with learner wording', {timeout:90000}, async()=>{
  const root=path.resolve(__dirname,'../..')
  // PortalFrame has no awaits; remove only its async declaration so the real
  // boundary, MUI wrapper and shared header can run in a client fixture.
  const syncFrame={name:'sync-portal-frame',setup(b){
    b.onLoad({filter:/portal-frame\.tsx$/},args=>({contents:fs.readFileSync(args.path,'utf8').replace('export async function PortalFrame(', 'export function PortalFrame('),loader:'tsx',resolveDir:path.dirname(args.path)}))
  }}
  const built=await require('esbuild').build({absWorkingDir:root,stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import NotFound from './app/(learner)/not-found';import {LearnerTheme} from './app/(learner)/_components/learner-theme';import {SiteHeader} from './app/(learner)/_components/site-header';createRoot(document.getElementById('root')).render(<LearnerTheme><SiteHeader/><NotFound/></LearnerTheme>);`,resolveDir:root,loader:'tsx'},bundle:true,write:false,platform:'browser',jsx:'automatic',loader:{'.css':'empty'},plugins:[syncFrame],alias:{'next/navigation':path.join(root,'tests/next-navigation-mock.mjs'),'next/link':path.join(root,'tests/next-navigation-mock.mjs')},define:{'process.env.NODE_ENV':'"test"'},logLevel:'silent'})
  const css=['app/tokens.css','site/site.css'].map(p=>fs.readFileSync(path.join(root,p),'utf8')).join('\n')
  const server=http.createServer((req,res)=>{
    if(req.url==='/courses/masa-banishima/mark.svg'){res.setHeader('Content-Type','image/svg+xml');res.end(fs.readFileSync(path.join(root,'public/courses/masa-banishima/mark.svg')))}
    else if(req.url==='/fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(built.outputFiles[0].contents)}
    else{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(`<html lang="he" dir="rtl"><style>${css}</style><body><div id="root"></div><script src="/fixture.js"></script></body></html>`)}
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  let browser
  try{
    browser=await require('playwright').chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
    const page=await browser.newPage({reducedMotion:'reduce'})
    await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort())
    await page.goto(`http://127.0.0.1:${server.address().port}/`)
    await page.locator('.site-not-found').waitFor()
    await page.evaluate(()=>document.fonts.ready)
    for(const width of [320,390,1280])for(const theme of ['light','dark']){
      await page.setViewportSize({width,height:900})
      await page.evaluate(t=>{document.documentElement.removeAttribute('data-'+(t==='dark'?'light':'dark'));document.documentElement.setAttribute('data-'+t,'')},theme)
      const label=`learner-404 ${width} ${theme}`
      const state=await page.evaluate(inspectUsability)
      assert.equal(state.theme,theme,label+' theme')
      assert.equal(state.overflow,false,label+' overflow')
      assert.deepEqual(state.tinyText,[],label+' 12px minimum')
      assert.deepEqual(state.tapTargets,[],label+' 44px targets')
      assert.equal(await page.locator('.site-not-found h1').textContent(),'העמוד אינו זמין',label+' learner title')
      assert.match(await page.locator('.site-not-found-copy p').textContent(),/אין לך גישה לתוכן/,label+' learner access wording')
      assert.equal(await page.locator('.site-not-found .site-button').count(),1,label+' one primary action')
      const primary=page.locator('.site-not-found .site-button').first()
      assert.equal(await primary.getAttribute('href'),'/',label+' home CTA')
      assert.equal(await primary.evaluate(e=>getComputedStyle(e).backgroundColor),theme==='dark'?'rgb(251, 191, 36)':'rgb(245, 158, 11)',label+' primary gold CTA')
      assert.equal(await page.locator('.site-not-found .site-button[href="/learn"]').count(),0,label+' no auth-specific action without a session')
      assert.equal(await page.locator('.site-not-found-links a').count(),5,label+' complete wayfinding')
      assert.equal(await page.locator('.MuiButton-outlined').count(),0,label+' no old sparse outlined CTA')
      if(process.env.P3_SHOTS&&width!==320){fs.mkdirSync(process.env.P3_SHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.P3_SHOTS,`after-learner-404-${width}-${theme}.png`),fullPage:true})}
    }
  }finally{await browser?.close();await new Promise(resolve=>server.close(resolve))}
})
