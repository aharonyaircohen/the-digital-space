'use strict'
// Real public component and CSS, owned in-memory rendering; no hosted writes/payment.
const {test}=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),http=require('node:http')
test('direct paid landing: refund below both CTAs, FAQ and 360 ILS; 390/1280 light/dark',{timeout:60000},async()=>{
 const root=path.resolve(__dirname,'../..')
 const built=await require('esbuild').build({stdin:{contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {JourneyBody} from './app/(landing)/courses/masa-banishima/body';import {journeySeedCopy} from './site/journey';export const html=renderToStaticMarkup(<JourneyBody copy={journeySeedCopy} offering={{state:'open',datesAnnounced:true,screeningRequired:false}}/>);`,resolveDir:root,loader:'tsx'},bundle:true,write:false,platform:'node',format:'cjs',packages:'external',jsx:'automatic',plugins:[{name:'inert-experience',setup(b){b.onLoad({filter:/experience\.tsx$/},()=>({contents:'export const LandingExperience=()=>null',loader:'js'}));b.onLoad({filter:/\.module\.css$/},()=>({contents:'export default {}',loader:'js'}))}}]})
 const mod={exports:{}};new Function('module','exports','require',built.outputFiles[0].text)(mod,mod.exports,require)
 const css=fs.readFileSync(path.join(root,'app/tokens.css'),'utf8')+fs.readFileSync(path.join(root,'public/courses/masa-banishima/design.css'),'utf8')
 const server=http.createServer((req,res)=>{res.setHeader('content-type','text/html; charset=utf-8');res.end(`<html dir="rtl"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body>${mod.exports.html}</body></html>`)})
 await new Promise(r=>server.listen(0,'127.0.0.1',r))
 let browser
 try{
  browser=await require('playwright').chromium.launch({headless:true,args:['--no-sandbox']})
  const page=await browser.newPage({serviceWorkers:'block'}),origin=`http://127.0.0.1:${server.address().port}`
  await page.route('**/*',r=>new URL(r.request().url()).origin===origin&&r.request().url()===origin+'/'?r.continue():r.abort())
  const refund=require('../../content/masa-direct-approved-copy.json').refundLine
  for(const width of [390,1280])for(const theme of ['light','dark']){
   await page.setViewportSize({width,height:900});await page.goto(origin)
   await page.evaluate(t=>{document.documentElement.removeAttribute('data-light');document.documentElement.removeAttribute('data-dark');document.documentElement.setAttribute('data-'+t,'')},theme)
   for(const id of ['hero-registration-note','details-registration-note']){
    const note=page.locator('#'+id),cta=page.locator(`a[aria-describedby="${id}"]`)
    assert.ok((await note.innerText()).endsWith(refund))
    assert.equal(await cta.getAttribute('href'),'/courses/masa-banishima/consent')
    assert.ok(await cta.evaluate((el,id)=>!!(el.compareDocumentPosition(document.getElementById(id))&Node.DOCUMENT_POSITION_FOLLOWING),id))
   }
   const faq=page.locator('#faq details').nth(4);await faq.locator('summary').click()
   assert.ok((await faq.locator('p').innerText()).endsWith(refund))
   assert.equal(await page.locator('.cta-price').count(),2)
   for(const text of await page.locator('.cta-price').allTextContents())assert.equal(text,'360 ₪')
   assert.ok(!(await page.locator('body').innerText()).includes('520 ₪'))
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
   if(process.env.MASA_SHOTS){fs.mkdirSync(process.env.MASA_SHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.MASA_SHOTS,`direct-${width}-${theme}.png`),fullPage:true})}
  }
 }finally{await browser?.close();await new Promise(r=>server.close(r))}
})
