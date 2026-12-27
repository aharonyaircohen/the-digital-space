'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const {once} = require('node:events')
const {chromium} = require('playwright')
const {guardedRoute, watchRuntime, waitForReady, layoutSnapshot, assertNativeOverflow, payloadRead, tableStateRead} = require('./cms-phase3-capture.cjs')
const {chromiumLaunchOptions} = require('./browser-launch.cjs')

test('read-only interception preserves a streamed boot script and blocks redirects, writes and external traffic', {timeout:30000}, async () => {
  let forbidden = 0
  const external = http.createServer((req, res) => {forbidden++;res.end('forbidden')})
  external.listen(0, '127.0.0.1');await once(external, 'listening')
  const server = http.createServer((req, res) => {
    if (req.url === '/redirect') {res.writeHead(302,{location:`http://127.0.0.1:${external.address().port}/private`});return res.end()}
    if (req.url === '/write' || req.url === '/private') {forbidden++;return res.end('forbidden')}
    if (req.url === '/boot.js') {
      res.setHeader('content-type','text/javascript')
      return res.end(`document.querySelector('button').disabled=false; document.querySelector('button').onclick=()=>document.querySelector('output').textContent='interactive'`)
    }
    res.setHeader('content-type','text/html')
    res.write('<html dir="rtl" data-light><body><header data-site-header><button aria-haspopup="menu" disabled>Theme</button></header><output>waiting</output>')
    setTimeout(()=>res.end('<script src="/boot.js"></script></body></html>'),50)
  })
  server.listen(0, '127.0.0.1');await once(server, 'listening')
  const origin=`http://127.0.0.1:${server.address().port}`
  const browser=await chromium.launch(chromiumLaunchOptions())
  try {
    const context=await browser.newContext({serviceWorkers:'block'})
    await context.route('**/*',route=>guardedRoute(route,origin))
    const page=await context.newPage(), assertRuntime=watchRuntime(page)
    assert.equal((await page.goto(origin)).status(),200)
    await waitForReady(page,'learner','light')
    await page.locator('button').click()
    assert.equal(await page.locator('output').textContent(),'interactive')
    assertRuntime()
    await page.evaluate(async externalOrigin=>{
      await Promise.all([
        fetch('/write',{method:'POST'}),fetch('/redirect'),fetch(externalOrigin+'/private'),
      ].map(promise=>promise.catch(()=>{})))
    },`http://127.0.0.1:${external.address().port}`)
    assert.equal(forbidden,0)
    // Broken boot code and React hydration warnings must fail independently.
    await page.evaluate(()=>console.error('Hydration failed because the server rendered HTML did not match'))
    assert.throws(assertRuntime,/runtime\/hydration/)
    const second=await context.newPage(), assertSecond=watchRuntime(second)
    await second.goto(origin)
    const pageError=second.waitForEvent('pageerror')
    await second.evaluate(()=>setTimeout(()=>{throw Error('fixture boot failure')},0))
    await pageError
    assert.throws(assertSecond,/runtime\/hydration/)
  } finally {
    await browser.close()
    await Promise.all([new Promise(resolve=>server.close(resolve)),new Promise(resolve=>external.close(resolve))])
  }
})

test('overflow ignores unpainted native controls but rejects visible form overflow and preserves document width', async () => {
  const browser=await chromium.launch(chromiumLaunchOptions())
  try {
    const page=await browser.newPage({viewport:{width:390,height:844}})
    await page.setContent(`<html dir="rtl"><body style="margin:0"><nav style="opacity:0"><div style="position:absolute;left:-16px;width:390px;height:40px"></div></nav><div style="position:fixed;left:-16px;width:390px;height:0"></div><div class="table" style="width:500px;height:20px"><div style="width:500px;height:20px"></div></div></body></html>`)
    const native=await page.evaluate(layoutSnapshot)
    assert.equal(native.rtl,'rtl');assert.equal(native.overflow,true);assert.equal(native.scrollWidth,500);assert.equal(native.outsideTables,0)
    await page.evaluate(()=>{const form=document.createElement('form');form.style.cssText='position:absolute;left:-16px;width:390px;height:40px';document.body.append(form)})
    assert.equal((await page.evaluate(layoutSnapshot)).outsideTables,1)
    await page.evaluate(()=>{document.querySelector('.table').style.width='600px'})
    assert((await page.evaluate(layoutSnapshot)).scrollWidth>native.scrollWidth)
  } finally {await browser.close()}
})

 test('native overflow baseline rejects any added form box or wider document', () => {
  const box={tag:'DIV',className:'collection-list__list-selection',left:-16,right:374,width:390,height:32}
  const control={scrollWidth:500,outsideTableBoxes:[box]}
  assertNativeOverflow({...control}, control, 390)
  assert.throws(()=>assertNativeOverflow({...control,scrollWidth:501},control,390))
  assert.throws(()=>assertNativeOverflow({...control,outsideTableBoxes:[box,{...box,tag:'FORM'}]},control,390))
  assert.throws(()=>assertNativeOverflow({...control,outsideTableBoxes:[{...box,left:-30}]},control,390))
})

const readRequest = (url, method='POST', headers={'x-payload-http-method-override':'GET'}, body={depth:'0','where[id][in][0]':'1'}) => ({url:()=>url, method:()=>method, headers:()=>headers, postDataJSON:()=>body})
test('Payload relationship query override becomes an actual GET; writes and unknown queries are denied', () => {
  const origin='http://127.0.0.1:8979', request=readRequest(origin+'/admin/api/surveys')
  const options=payloadRead(request,origin)
  assert.equal(options.method,'GET');assert.equal(options.postData,'')
  assert.equal(new URL(options.url).searchParams.get('where[id][in][0]'),'1')
  assert.equal(options.headers['x-payload-http-method-override'],undefined)
  for(const candidate of [readRequest(origin+'/admin/api/surveys','POST',{}),readRequest(origin+'/admin/api/surveys','POST',{'x-payload-http-method-override':'DELETE'}),readRequest(origin+'/admin/api/surveys','GET',{'x-payload-http-method-override':'DELETE'}),readRequest(origin+'/admin/api/surveys','POST',{'x-payload-http-method-override':'GET'},{data:'write'}),readRequest(origin+'/admin/api/surveys/1'),readRequest('https://outside.invalid/admin/api/surveys')]) assert.equal(payloadRead(candidate,origin),null)
})

test('only the pinned exact native join table-state call can reach Next server functions', () => {
  const origin='http://127.0.0.1:8979',fixture={courseId:10,lessonId:20,tableStateActionId:'a'.repeat(40)}
  const action={name:'table-state',args:{fallbackLocale:false,collectionSlug:'survey-assignments',columns:'$undefined',data:'$undefined',enableRowSelections:false,orderableFieldName:'$undefined',parent:{id:10,collectionSlug:'courses',joinPath:'surveyAssignments'},query:{limit:10,sort:'$undefined',where:{course:{equals:10}}},renderRowTypes:false,tableAppearance:'condensed'},locale:'$undefined'}
  const request=body=>readRequest(origin+'/admin/collections/courses/10','POST',{'next-action':fixture.tableStateActionId},body)
  assert.equal(tableStateRead(request([action]),origin,fixture),true)
  for(const body of [[{...action,name:'schedule-publish'}],[{...action,args:{...action.args,data:{id:10}}}],[{...action,args:{...action.args,parent:{...action.args.parent,id:11}}}],[action,action],action]) assert.equal(tableStateRead(request(body),origin,fixture),false)
  assert.equal(tableStateRead({...request([action]),headers:()=>({'next-action':'b'.repeat(40)})},origin,fixture),false)
})

test('the offline editor version matches Payload loader without changing the app peer dependency', async () => {
  const path=require('node:path')
  const config=require(path.join(path.dirname(require.resolve('@monaco-editor/loader')),'config/index.js')).default
  const editorPackage=require(path.resolve(path.dirname(require.resolve('cms-qa-monaco')),'../../../package.json'))
  assert.equal(config.paths.vs,`https://cdn.jsdelivr.net/npm/monaco-editor@${editorPackage.version}/min/vs`)
  const browser=await chromium.launch(chromiumLaunchOptions())
  try {
    const context=await browser.newContext({serviceWorkers:'block'}),page=await context.newPage()
    context.setDefaultTimeout(15000)
    let externalFetches=0
    await context.route('**/*',route=>guardedRoute({...route,
      request:()=>route.request(),fulfill:options=>route.fulfill(options),abort:()=>route.abort(),
      fetch:async()=>{externalFetches++;throw Error('external network must never be reached')},
    },'http://127.0.0.1:8979'))
    const assertRuntime=watchRuntime(page)
    await page.setContent('<html dir="rtl"><body><div id="editor" style="width:300px;height:200px"></div></body></html>')
    await page.addScriptTag({url:config.paths.vs+'/loader.js'})
    await page.evaluate(vs=>new Promise((resolve,reject)=>{
      globalThis.require.config({paths:{vs}})
      globalThis.require(['vs/editor/editor.main'],()=>{globalThis.monaco.editor.create(document.querySelector('#editor'),{value:'{}',language:'json'});resolve()},reject)
    }),config.paths.vs)
    await page.locator('.monaco-editor').waitFor({state:'visible'})
    assert.equal(externalFetches,0)
    assertRuntime()
  } finally {await browser.close()}
})
