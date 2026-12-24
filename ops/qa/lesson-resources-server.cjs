'use strict'
const fs=require('node:fs')
const path=require('node:path')
const http=require('node:http')
const {pathToFileURL}=require('node:url')
async function startResourceServer({root=path.resolve(__dirname,'../..'),port=3424}={}){
  const {loadPlan}=await import(pathToFileURL(path.join(root,'staging/chronic-dehydration-full-import.mjs')).href)
  const unit=loadPlan().units[9]
  const build=await require(require.resolve('esbuild',{paths:[root]})).build({absWorkingDir:root,entryPoints:['tests/lesson-resources-fixture.tsx'],bundle:true,write:false,platform:'browser',jsx:'automatic',alias:{'next/navigation':path.join(root,'tests/lesson-ux-router.mjs'),'next/link':path.join(root,'tests/lesson-ux-router.mjs')},define:{'process.env.NODE_ENV':'"test"'},logLevel:'silent'})
  const tokens=fs.readFileSync(path.join(root,'app/tokens.css'),'utf8')
  const fixture=JSON.stringify({body:unit.body,title:unit.title,previousTitle:loadPlan().units[8].title}).replace(/</g,'\\u003c')
  const assets=new Map([
    ...['journey-serif','journey-serif-latin','journey-sans','journey-sans-latin'].map(name=>[`/courses/masa-banishima/fonts/${name}.woff2`,'font/woff2']),
    ['/courses/masa-banishima/mark.svg','image/svg+xml'],
  ])
  const server=http.createServer((req,res)=>{
    const pathname=new URL(req.url,'http://localhost').pathname
    if(assets.has(pathname)){res.setHeader('content-type',assets.get(pathname));return res.end(fs.readFileSync(path.join(root,'public',pathname)))}
    if(pathname==='/fixture.js'){res.setHeader('content-type','text/javascript');return res.end(build.outputFiles[0].contents)}
    if(pathname.startsWith('/admin/api/')){res.setHeader('content-type','application/json');return res.end('[]')}
    res.setHeader('content-type','text/html');res.end('<!doctype html><html dir="rtl" lang="he"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>'+tokens+'</style><div id="root"></div><script>window.__LESSON20__='+fixture+'</script><script src="/fixture.js"></script></html>')
  })
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve)})
  return server
}
module.exports={startResourceServer}
if(require.main===module)startResourceServer({root:process.env.LESSON_LINK_REPO||path.resolve(__dirname,'../..'),port:Number(process.env.LESSON_LINK_PORT||3424)}).then(server=>{
  for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>server.close(()=>process.exit(0)))
}).catch(error=>{console.error(error);process.exitCode=1})
