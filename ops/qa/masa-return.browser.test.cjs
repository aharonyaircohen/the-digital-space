'use strict'
// Real async return route and styles, isolated server identity/payment fixtures.
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const http=require('node:http')
const {inspectUsability}=require('./visual-pr-gate.cjs')
test('Masa return states render only verified paid access at 390/1280 in both themes',{timeout:60000},async()=>{
 const root=path.resolve(__dirname,'../..')
 const built=await require('esbuild').build({absWorkingDir:root,stdin:{contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import Page from './app/(landing)/courses/masa-banishima/welcome/page';export async function render(){return renderToStaticMarkup(await Page())}`,resolveDir:root,loader:'tsx'},bundle:true,write:false,platform:'node',format:'cjs',packages:'external',jsx:'automatic',plugins:[{name:'server-fixtures',setup(b){
  b.onResolve({filter:/^(payload|@payload-config|next\/headers)$/},args=>({path:args.path,namespace:'server'}))
  b.onLoad({filter:/.*/,namespace:'server'},()=>({contents:'export default {};export const headers=()=>new Headers();export const getPayload=async()=>({auth:async()=>({user:{id:99,role:"learner"}}),db:{pool:{}}});',loader:'js'}))
  b.onLoad({filter:/site\/seo\.ts$/},()=>({contents:'export const metadataForContent=()=>({});',loader:'js'}))
  b.onLoad({filter:/auth\/google-config\.ts$/},()=>({contents:'export const googleConfig=()=>null;',loader:'js'}))
  b.onLoad({filter:/journey\/policy\.ts$/},()=>({contents:'export const masaJourneyEnabled=()=>true;',loader:'js'}))
  b.onLoad({filter:/journey\/status\.ts$/},()=>({contents:'export const masaPaymentStatus=async()=>({state:globalThis.__masaReturnState,paid:globalThis.__masaReturnState==="paid",courseId:8});',loader:'js'}))
  b.onLoad({filter:/staging\/environment\.ts$/},()=>({contents:'export const appEnvironment=()=>"staging";',loader:'js'}))
 }}],logLevel:'silent'})
 const mod={exports:{}};new Function('module','exports','require',built.outputFiles[0].text)(mod,mod.exports,require)
 const states={}
 for(const state of ['paid','pending','review','failed']){globalThis.__masaReturnState=state;states[state]=await mod.exports.render()}
 delete globalThis.__masaReturnState
 const css=['app/tokens.css','public/courses/masa-banishima/design.css','public/courses/masa-banishima/consent.css'].map(p=>fs.readFileSync(path.join(root,p),'utf8')).join('\n')
 const server=http.createServer((req,res)=>{res.setHeader('content-type','text/html; charset=utf-8');res.end(`<html dir="rtl"><head><style>${css}</style></head><body>${states[req.url.slice(1)]||''}</body></html>`)})
 await new Promise(r=>server.listen(0,'127.0.0.1',r))
 let browser
 try{
  browser=await require('playwright').chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
  const page=await browser.newPage({serviceWorkers:'block'}),origin=`http://127.0.0.1:${server.address().port}`
  await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
  for(const state of Object.keys(states))for(const width of [390,1280])for(const theme of ['light','dark']){
   await page.setViewportSize({width,height:900});await page.goto(origin+'/'+state)
   await page.evaluate(t=>document.documentElement.setAttribute('data-'+t,''),theme)
   const text=await page.locator('h1').innerText()
   const policy=require('../../content/masa-direct-approved-copy.json').refundLine
   const channel='לביטול כתבו ל-the.digital.reality.space@gmail.com.'
   const bodyText=await page.locator('body').innerText()
   assert.equal(bodyText.includes(policy+' '+channel),state==='paid')
   assert.equal(bodyText.includes(channel),state==='paid')
   assert.equal(await page.locator('a[href="/learn/8"]').count(),state==='paid'?1:0)
   assert.equal(text,require('../../content/masa-payment-approved-copy.json').return[state].title)
   const usability=await page.evaluate(inspectUsability);assert.equal(usability.overflow,false);assert.deepEqual(usability.tapTargets,[])
   if(process.env.MASA_SHOTS){fs.mkdirSync(process.env.MASA_SHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.MASA_SHOTS,`return-${state}-${width}-${theme}.png`),fullPage:true})}
  }
 }finally{await browser?.close();await new Promise(r=>server.close(r))}
})
