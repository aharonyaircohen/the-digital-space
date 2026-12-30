/** UI interaction/screenshot runner. Uses real component; synthetic API responses, never sends. */
const {chromium}=require('/srv/ops/qa/node_modules/playwright')
const http=require('node:http'),fs=require('node:fs/promises')
async function main(){
 const job=process.env.MASA_QA_JOB
 if(!job)throw Error('MASA_QA_JOB required')
 const root=process.env.MASA_QA_REPO||require('node:path').resolve(__dirname,'../..')
 const {build}=require(root+'/node_modules/esbuild')
 const {outputFiles}=await build({stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {MasaEmailGate} from './app/(payload)/admin/_components/masa-email-gate.tsx';createRoot(document.getElementById('root')).render(<MasaEmailGate/>);`,resolveDir:root,loader:'tsx'},bundle:true,jsx:'automatic',write:false})
 const script=outputFiles[0].contents
 const server=http.createServer((req,res)=>{
  if(req.url==='/bundle.js'){res.setHeader('content-type','text/javascript');res.end(script);return}
  res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font:16px Arial;margin:20px}fieldset{display:grid;gap:12px;min-width:0}label{overflow-wrap:anywhere}input{max-width:100%}output{overflow-wrap:anywhere}input,textarea,button{font:inherit;box-sizing:border-box}textarea{max-width:100%}button{padding:8px}pre{max-width:100%}</style><main id="root"></main><script src="/bundle.js"></script>')
 })
 await new Promise(r=>server.listen(0,'127.0.0.1',r))
 const browser=await chromium.launch({headless:true,args:['--no-sandbox']})
 try{
  for(const width of [390,1280])for(const theme of ['light','dark']){
   const page=await browser.newPage({viewport:{width,height:1000},colorScheme:theme})
   const calls=[]
   await page.route('**/admin/api/masa-email-gate/*',async route=>{
    const request=route.request(),body=request.postDataJSON()
    calls.push(body?.action||'dry-run')
    await route.fulfill({json:body?{ok:true}:{counts:[{type:'welcome',due:1,blocked:2,expired:0}]}})
   })
   await page.goto('http://127.0.0.1:'+server.address().port)
   await page.getByLabel('Cohort ID',{exact:true}).fill('2')
   await page.getByRole('button',{name:'Dry run',exact:true}).click()
   await page.getByRole('status').filter({hasText:'welcome'}).waitFor()
   await page.getByRole('button',{name:'Approve readiness',exact:true}).click()
   await page.getByRole('status').filter({hasText:'true'}).waitFor()
   await page.getByRole('button',{name:'Revoke readiness',exact:true}).click()
   await page.getByLabel('Draft source JSON').fill(JSON.stringify({key:'welcome',subject:'Synthetic',body:'Synthetic',trigger:'enrollment',offsetHours:0,windowHours:12}))
   await page.getByRole('button',{name:'Create unapproved draft',exact:true}).click()
   await page.getByRole('status').filter({hasText:'true'}).waitFor()
   const journey=[]
   await page.route('**/admin/api/masa-journey',async route=>{
    const request=route.request(),body=request.postDataJSON();journey.push(body?.action||'load')
    await route.fulfill({json:body?body.action==='account'?{login:'/auth/masa-test?ticket=synthetic-ticket'}:{opening:{captured:1},confirmation:{captured:1}}:{enabled:true,captures:[{kind:'opening',to:'invited@example.com',subject:'TEST date',text:'TEST — 1 February 2027',html:'<p>TEST — 1 February 2027</p>',capturedAt:'2026-12-30'}]}})
   })
   await page.getByRole('button',{name:'Load captured emails',exact:true}).click()
   await page.getByRole('button',{name:'Capture date emails after readiness approval',exact:true}).click()
   await page.getByLabel('Invited example.com email').fill('invited@example.com')
   await page.getByRole('button',{name:'Create one-time invited signup link'}).click()
   await page.getByRole('link',{name:'TEST — Invited signup'}).waitFor()
   await page.getByText('opening — invited@example.com — TEST date',{exact:true}).click()
   await page.frameLocator('iframe[title="Captured email 0"]').getByText('TEST — 1 February 2027').waitFor()
   if(JSON.stringify(journey)!==JSON.stringify(['load','capture','account']))throw Error('Missing journey operation')
   if(JSON.stringify(calls)!==JSON.stringify(['dry-run','approve','revoke','draft']))throw Error('Missing operation '+calls)
   if(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth))throw Error('Horizontal overflow')
   await page.screenshot({path:job+`/shots/masa-${width}-${theme}.png`,fullPage:true})
   await page.close()
  }
  console.log('PASS real components: dry-run approve revoke draft, capture viewer and synthetic signup link, 390/1280 light/dark screenshots, no overflow')
 }finally{await browser.close();await new Promise(r=>server.close(r))}
}
main().catch(e=>{console.error(e);process.exitCode=1})
