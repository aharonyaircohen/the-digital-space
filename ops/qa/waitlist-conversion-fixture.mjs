// Local synthetic fixture running the actual wizard. No Payload or provider access.
import http from 'node:http'
import {createRequire} from 'node:module'
import {readFile,mkdir,writeFile} from 'node:fs/promises'
import path from 'node:path'
import {build} from 'esbuild'
import {approvedTemplates} from '../../conversion/templates/approved.ts'
import {renderConversion} from '../../conversion/templates.ts'
import {manualAcknowledgment} from '../../conversion/policy.ts'
const scratch=process.env.TMPDIR
if(!scratch||!path.isAbsolute(scratch))throw Error('Set absolute job TMPDIR')
if(process.env.EMAIL_SENDING_ENABLED!=='false')throw Error('Sending must remain disabled')
const out=path.join(scratch,'conversion-browser');await mkdir(out,{recursive:true})
const stub='export const useAuth=()=>({user:{role:"admin",disabled:false}})'
await writeFile(path.join(out,'payload-stub.js'),stub)
const entry=`import React from ${JSON.stringify(path.join(process.cwd(),'node_modules/react/index.js'))};import {createRoot} from ${JSON.stringify(path.join(process.cwd(),'node_modules/react-dom/client.js'))};import {Wizard} from ${JSON.stringify(path.join(process.cwd(),'app/(payload)/admin/_components/waitlist-conversion.tsx'))};createRoot(document.getElementById('root')).render(React.createElement(Wizard,{courseId:1}));`
await build({stdin:{contents:entry,resolveDir:process.cwd(),loader:'tsx'},outfile:path.join(out,'bundle.js'),bundle:true,format:'iife',jsx:'automatic',alias:{'@payloadcms/ui':path.join(out,'payload-stub.js')},define:{'process.env.NODE_ENV':'"development"'}})
let offering=null,batches=[],journalCount=0
const reply=(res,value,status=200)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(value))}
const server=http.createServer(async(req,res)=>{
 const u=new URL(req.url,'http://127.0.0.1')
 if(u.pathname==='/bundle.js'){res.writeHead(200,{'Content-Type':'application/javascript'});res.end(await readFile(path.join(out,'bundle.js')));return}
 if(u.pathname.startsWith('/admin/api/')){
  const body=req.method==='POST'?JSON.parse(await Array.fromAsync(req).then(chunks=>Buffer.concat(chunks).toString())):{}
  if(u.pathname.endsWith('/command')){
   if(body.action==='save')offering={id:1,state:'draft',revision:(offering?.revision||0)+1,priority:body.priority,cohort_id:body.cohortId,capacity:body.capacity,recommended_minimum:body.recommendedMinimum,starts_at:null,expires_at:null}
   if(body.action==='confirm')offering={...offering,state:offering.priority?'ready':'public_open',revision:offering.revision+1}
   if(body.action==='cancel')offering={...offering,state:'closed',revision:offering.revision+1}
   if(body.action==='public')offering={...offering,state:'public_open',revision:offering.revision+1}
   journalCount++;reply(res,offering);return
  }
  if(u.pathname.endsWith('/preview')){
   const kind=u.searchParams.get('kind')||'opening',deadline='24/12/2026 20:00',input={courseTitle:'Synthetic course',firstName:'Synthetic',deadline,link:'https://example.invalid/courses/synthetic/consent'}
   reply(res,{digest:'a'.repeat(64),snapshot:{kind,deadline,recipients:[{id:1}],next:null},sample:renderConversion(kind,input),fallback:renderConversion(kind,{...input,firstName:''})});return
  }
  if(u.pathname.endsWith('/prepare')){const b={id:batches.length+1,kind:body.kind,status:'prepared',digest:body.digest};batches.push(b);journalCount++;reply(res,b);return}
  if(u.pathname.endsWith('/approve')){
   if(!body.acknowledgment||!body.commitAtExpiry){reply(res,{error:'manual_opening_commitment_required'},422);return}
   batches=batches.map(b=>b.id===body.batchId?{...b,status:'approved'}:b)
   offering={...offering,state:'priority_open',revision:offering.revision+1,starts_at:new Date().toISOString(),expires_at:new Date(Date.now()+48*3600000).toISOString()};journalCount++;reply(res,{id:body.batchId});return
  }
  if(u.pathname.endsWith('/dispatch')){reply(res,{disabled:true,sent:0});return}
  reply(res,{offering,cohorts:[{id:1,label:'Synthetic live cohort',delivery_type:'live'}],counts:[{status:'waiting',count:1}],batches,csrf:'synthetic-fixture-only',now:new Date().toISOString(),manualAcknowledgment,journalCount});return
 }
 res.writeHead(200,{'Content-Type':'text/html'});res.end('<!doctype html><html lang="en" dir="ltr"><meta name="viewport" content="width=device-width, initial-scale=1"><style>*{box-sizing:border-box}body{font:16px/1.5 system-ui;margin:0;padding:24px;color:#182025;background:#fff}body.dark{background:#151b20;color:#f8f8f8}#root{max-width:900px;margin:auto}button,input,select{margin:8px;max-width:100%}button{padding:10px}label{display:block}iframe{display:block}p{overflow-wrap:anywhere}</style><body><main id="root"></main><script>if(matchMedia("(prefers-color-scheme: dark)").matches)document.body.className="dark"</script><script src="/bundle.js"></script></body></html>')
})
const port=Number(process.env.CONVERSION_QA_PORT||8899)
await new Promise(resolve=>server.listen(port,'127.0.0.1',resolve))
console.log(`Synthetic fixture http://127.0.0.1:${port}; templates: ${approvedTemplates.length}; no network email or database`)
if(process.env.CONVERSION_QA_RUN==='true') {
 const require=createRequire('/srv/ops/qa/package.json'),{chromium}=require('playwright')
 const browser=await chromium.launch({headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
 const evidence=[]
 try {
  for(const width of [390,1280])for(const theme of ['light','dark']){
   offering=null;batches=[]
   const page=await browser.newPage({viewport:{width,height:900},colorScheme:theme})
   let external=0;await page.route('**/*',route=>{if(!route.request().url().startsWith(`http://127.0.0.1:${port}`)){external++;return route.abort()}return route.continue()})
   await page.goto(`http://127.0.0.1:${port}`)
   await page.getByRole('button',{name:'Next',exact:true}).click()
   await page.getByRole('button',{name:'Save draft',exact:true}).click()
   await page.getByRole('button',{name:'Confirm opening',exact:true}).click()
   await page.getByRole('button',{name:'Preview opening batch',exact:true}).click()
   await page.getByRole('button',{name:'Prepare exact snapshot',exact:true}).click()
   const launch=page.getByRole('button',{name:'Approve and launch exact batch',exact:true});if(!await launch.isDisabled())throw Error('Acknowledgments must start unchecked')
   const checks=page.getByRole('checkbox');await checks.nth(0).check();await checks.nth(1).check();await launch.click()
   await page.getByText('State: priority_open.',{exact:false}).waitFor()
   if(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth))throw Error('Horizontal overflow')
   const text=await page.locator('body').innerText();if(/[\u0590-\u05ff]/.test(text))throw Error('Admin Hebrew outside isolated preview')
   await page.keyboard.press('Tab');await page.screenshot({path:path.join(out,`wizard-${width}-${theme}.png`),fullPage:true})
   if(external)throw Error('External requests occurred')
   evidence.push({width,theme,external,acknowledgmentsUnchecked:true,keyboard:true,overflow:false})
   await page.close()
  }
  await writeFile(path.join(out,'evidence.json'),JSON.stringify(evidence,null,2));console.log('PASS synthetic real wizard browser matrix: 4 scenarios')
 }finally{await browser.close();await new Promise(resolve=>server.close(resolve))}
}