'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const http=require('node:http')
const {createHomeRenderer,browserClient}=require('../../tests/home-digital-space-render.cjs')
const {runHomeDigitalSpace,preservedSlots}=require('./home-digital-space-copy.cjs')

test('hydrated real homepage: 390/1280, both themes, guest/learner and breakpoint stress',{timeout:300000},async()=>{
  const root=path.resolve(__dirname,'../..')
  const renderer=await createHomeRenderer(), prior=await createHomeRenderer({baseline:true})
  const pages={},baseline={}
  const {Window}=await import('happy-dom')
  for(const viewer of ['guest','learner']){
    pages[viewer]=await renderer.render({viewer,articleCount:3});pages['long-'+viewer]=await renderer.render({viewer,courseCount:1,articleCount:1,courseTitle:'Existing course title '.repeat(16),articleTitle:'Existing article title '.repeat(16)});pages['baseline-'+viewer]=await prior.render({viewer,articleCount:3})
    const window=new Window();window.document.body.innerHTML=(await prior.render({viewer,articleCount:3})).html
    baseline[viewer]=preservedSlots(window.document);await window.happyDOM.abort()
  }
  const client=await browserClient()
  const css=['app/tokens.css','site/site.css','site/home-canonical.css','site/brand-footer.css','site/article-image.css'].map(file=>fs.readFileSync(path.join(root,file),'utf8')).join('\n')
  const server=http.createServer((request,response)=>{
    if(!['GET','HEAD','OPTIONS'].includes(request.method)){response.writeHead(405).end();return}
    const url=new URL(request.url,'http://127.0.0.1')
    if(url.pathname==='/client.js'){response.setHeader('Content-Type','text/javascript');response.end(client);return}
    if(!['/','/baseline'].includes(url.pathname)){
      const file=path.resolve(root,'public','.'+decodeURIComponent(url.pathname))
      if(!file.startsWith(path.join(root,'public')+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){response.writeHead(404).end();return}
      response.setHeader('Content-Type',file.endsWith('.svg')?'image/svg+xml':file.endsWith('.woff2')?'font/woff2':file.endsWith('.jpg')?'image/jpeg':'application/octet-stream')
      response.end(fs.readFileSync(file));return
    }
    const viewer=url.searchParams.get('viewer')==='learner'?'learner':'guest',page=pages[(url.pathname==='/baseline'?'baseline-':url.searchParams.get('fixture')==='long'?'long-':'')+viewer]
    const data=JSON.stringify({main:page.main,signedIn:viewer==='learner',sources:page.sources}).replaceAll('<','\\u003c')
    response.setHeader('Content-Type','text/html; charset=utf-8')
    response.end('<!doctype html><html lang="he" dir="rtl"><head><style>'+css+'</style></head><body><div id="app">'+page.html+'</div><script type="application/json" id="home-props">'+data+'</script><script src="/client.js"></script></body></html>')
  })
  let browser
  try{
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
    browser=await require('playwright').chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
    assert.ok(process.env.HOME_DIGITAL_SPACE_SHOTS,'HOME_DIGITAL_SPACE_SHOTS required')
    if(process.env.HOME_DIGITAL_SPACE_INSTALLED_CLI){
      const {promisify}=require('node:util'),{execFile}=require('node:child_process')
      await promisify(execFile)(process.execPath,[process.env.HOME_DIGITAL_SPACE_INSTALLED_CLI],{timeout:180000,
        env:{...process.env,SITE_SOURCE:root,BASE_URL:'http://127.0.0.1:'+server.address().port,OUT_DIR:process.env.HOME_DIGITAL_SPACE_SHOTS}})
      const report=JSON.parse(fs.readFileSync(path.join(process.env.HOME_DIGITAL_SPACE_SHOTS,'home-digital-space-copy.json'),'utf8'))
      assert.equal(report.cells.length,8);return
    }
    const cells=await runHomeDigitalSpace({browser,root,baseUrl:'http://127.0.0.1:'+server.address().port,outDir:process.env.HOME_DIGITAL_SPACE_SHOTS,baseline})
    assert.equal(cells.length,8)
  }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));delete globalThis.__homePayload;delete globalThis.__homeUser}
})
