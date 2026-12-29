'use strict'
// Actual page renderer + parsed browser POST + in-memory persistence; all network loopback-only.
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const http=require('node:http')

test('water links directly to enrollment; general signup requires consent in both themes', {timeout:90000}, async()=>{
  const root=path.resolve(__dirname,'../..')
  const seed=fs.readFileSync(path.join(root,'site/seed.ts'),'utf8')
  const data=seed.slice(seed.indexOf('const mountain ='),seed.indexOf('export const menuSeeds')).replaceAll('export const','const')
  const built=await require('esbuild').build({absWorkingDir:root,
    stdin:{contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {ContentPage} from './site/renderer';export {parseInterestForm} from './landing/interest-parse';export {submitSiteInterest} from './site/interest';export {loadSitePage} from './site/data';export const html=async(path)=>renderToStaticMarkup(await ContentPage({path}));`,resolveDir:root,loader:'tsx'},
    bundle:true,write:false,platform:'node',format:'cjs',packages:'external',jsx:'automatic',loader:{'.css':'empty'},logLevel:'silent',
    plugins:[{name:'read-only-fixture',setup(b){
      b.onLoad({filter:/site\/data\.ts$/},()=>({contents:`import {chronicDehydrationEntry} from '../courses/chronic-dehydration-policy';import {homeCopy} from './home-about-copy';import {approvedPublicCopy} from './approved-public-copy';${data}\nwaterSeed.sections.forEach((s,i)=>s.id='water-'+i);homeSeed.sections.forEach((s,i)=>s.id='general-'+i);export const loadSitePage=(path)=>path==='/water'?waterSeed:homeSeed;export const loadCatalogEntries=()=>[];export const loadLatestArticles=()=>[];`,loader:'ts'}))
      b.onLoad({filter:/site\/motion\.tsx$/},()=>({contents:'export const SiteMotion=()=>null;',loader:'js'}))
    }}]})
  const mod={exports:{}};new Function('module','exports','require',built.outputFiles[0].text)(mod,mod.exports,require)
  const waterHTML=await mod.exports.html('/water'),signupHTML=await mod.exports.html('/signup-fixture'),doc=mod.exports.loadSitePage('/signup-fixture')
  const css=['app/tokens.css','site/site.css', 'site/article-image.css'].map(p=>fs.readFileSync(path.join(root,p),'utf8')).join('\n')
  const server=http.createServer((req,res)=>{
    const font=/^\/courses\/masa-banishima\/(fonts\/journey-(?:sans|serif)(?:-latin)?\.woff2)$/.exec(req.url)
    if(font){res.setHeader('Content-Type','font/woff2');res.end(fs.readFileSync(path.join(root,'public/courses/masa-banishima',font[1])));return}
    res.setHeader('Content-Type','text/html; charset=utf-8');res.end(`<html lang="he" dir="rtl"><style>${css}</style><body>${req.url==='/water'?waterHTML:signupHTML}</body></html>`)
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  let browser
  const stored=[]
  const payload={find:async()=>({docs:[doc]}),create:async({data})=>{stored.push(data)},db:{pool:{connect:async()=>({query:async()=>({rows:[{count:'0'}]}),release(){}})}}}
  try {
    browser=await require('playwright').chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
    const page=await browser.newPage({reducedMotion:'reduce',serviceWorkers:'block'})
    const origin=`http://127.0.0.1:${server.address().port}`
    let body
    await page.route('**/*',async r=>{
      const req=r.request()
      if(new URL(req.url()).origin!==origin)return r.abort()
      if(req.method()==='POST'&&new URL(req.url()).pathname==='/site/updates'){
        body=req.postData();return r.fulfill({status:200,contentType:'text/html',body:'<html lang="he" dir="rtl"><body>Fixture saved</body></html>'})
      }
      return req.method()==='GET'?r.continue():r.abort()
    })
    for(const width of [320,390,1280])for(const theme of ['light','dark']){
      body=undefined
      await page.setViewportSize({width,height:900})
      await page.goto(origin+'/water')
      await page.evaluate(t=>{document.documentElement.setAttribute('data-'+t,'');return document.fonts.ready},theme)
      assert.equal(await page.locator('form').count(),0,'approved water page has no updates form')
      const enroll=page.locator('.site-hero .site-actions a').first()
      assert.equal(await enroll.getAttribute('href'),'/courses/chronic-dehydration/enroll')
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
      if(process.env.UX1W_SHOTS&&width!==320){fs.mkdirSync(process.env.UX1W_SHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.UX1W_SHOTS,`water-${width}-${theme}.png`),fullPage:true})}
      await page.goto(origin+'/signup-fixture')
      await page.evaluate(t=>{document.documentElement.setAttribute('data-'+t,'');return document.fonts.ready},theme)
      const marketing=page.locator('input[name="marketing"]')
      assert.equal(await marketing.isChecked(),false)
      assert.notEqual(await marketing.getAttribute('required'),null)
      const button=page.locator('form button[type="submit"]')
      await page.locator('input[name="name"]').fill('Fixture')
      await page.locator('input[name="email"]').fill('water@example.invalid')
      await button.click()
      assert.equal(body,undefined,'browser blocks signup without consent')
      const missingConsent=new FormData();missingConsent.set('name','Fixture');missingConsent.set('email','water@example.invalid')
      const rejected=mod.exports.parseInterestForm(missingConsent)
      assert.equal(rejected.ok,true);assert.equal(rejected.value.marketingOptIn,false,'parser records missing consent for server validation')
      assert.equal(await mod.exports.submitSiteInterest(payload,{name:'Fixture',email:'water@example.invalid',marketingOptIn:false,path:'/signup-fixture',section:doc.sections.at(-1).id,ip:'127.0.0.1'}),'invalid')
      await marketing.check()
      const request=page.waitForRequest(r=>r.method()==='POST'&&new URL(r.url()).pathname==='/site/updates')
      await button.click();await request;await page.waitForLoadState('load')
      const fields=new URLSearchParams(body)
      assert.equal(fields.get('request'),null)
      assert.equal(fields.get('marketing'),'on')
      assert.equal(fields.get('path'),'/signup-fixture')
      const form=new FormData();for(const [key,value]of fields)form.append(key,value)
      const parsed=mod.exports.parseInterestForm(form);assert.equal(parsed.ok,true)
      assert.equal(await mod.exports.submitSiteInterest(payload,{...parsed.value,path:fields.get('path'),section:fields.get('section'),request:fields.get('request'),ip:'127.0.0.1'}),'stored')
      assert.equal(stored.at(-1).marketingOptIn,true)
      assert.equal(stored.at(-1).source,'site_updates')
      assert.equal(stored.at(-1).slug,'site-space')
    }
    assert.equal(stored.length,6)
  }finally{await browser?.close();await new Promise(resolve=>server.close(resolve))}
})
