'use strict'
// Read-only staging gate. Run after deploying this candidate, never submit forms.
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const {pathToFileURL} = require('node:url')
const {createRequire} = require('node:module')
const root = path.resolve(process.env.SOCIAL_METADATA_REPO || path.join(__dirname,'../..'))
const requireRepo = createRequire(path.join(root,'package.json'))
const sharp = requireRepo('sharp')
const origin = process.env.SOCIAL_METADATA_BASE_URL || 'https://course-hub-private-preview.onrender.com'
assert.equal(origin,'https://course-hub-private-preview.onrender.com','approved staging origin only')
const read = async url => {
  const target = new URL(url,origin)
  assert.equal(target.origin,origin,'no credentials or cross-origin fetches')
  assert.ok(!target.username && !target.password)
  return fetch(target,{redirect:'manual',signal:AbortSignal.timeout(20000),headers:{'user-agent':'Twitterbot/1.0'}})
}
async function documents(collection) {
  const docs=[]
  for(let page=1;page<=100;page++) {
    const response=await read(`/admin/api/${collection}?depth=0&draft=false&limit=100&page=${page}`)
    assert.equal(response.status,200,collection+' anonymous enumeration')
    const data=await response.json();assert.ok(Array.isArray(data.docs))
    docs.push(...data.docs)
    if(!data.hasNextPage)return docs
  }
  throw Error('bounded staging enumeration exceeded 100 pages')
}
async function main() {
  const {assertSocial}=await import(pathToFileURL(path.join(root,'tests/public-social-metadata.integration.mjs')).href)
  const {safePublicImage}=await import(pathToFileURL(path.join(root,'site/social-image.ts')).href)
  const {routePolicyFor}=await import(pathToFileURL(path.join(root,'site/public-route-policy.ts')).href)
  const urls=new Set(['/','/about','/water','/systems','/articles','/courses/masa-banishima','/login','/login/test','/purchase/thanks'])
  const [pages,systems,articles]=await Promise.all(['site-pages','site-systems','site-articles'].map(documents))
  for(const page of pages)if(page.path&&routePolicyFor(page.path)?.kind==='public')urls.add(page.path==='/home'?'/':page.path)
  for(const system of systems)if(system.article)urls.add('/systems/'+encodeURIComponent(system.slug))
  for(const article of articles)urls.add('/articles/'+article.sourceId)
  const images=new Set()
  for(const route of urls) {
    const response=await read(route)
    assert.equal(response.status,200,route+' staging readiness')
    const tags=assertSocial(await response.text(),{path:route},origin,true)
    images.add(tags['og:image'])
  }
  for(const image of images) {
    const target=new URL(image)
    assert.ok(safePublicImage(image,origin),'approved public media policy')
    const response=await fetch(target,{redirect:'manual',signal:AbortSignal.timeout(20000)})
    assert.equal(response.status,200,'staging media readiness')
    assert.match(response.headers.get('content-type')||'',/^image\//)
    const info=await sharp(Buffer.from(await response.arrayBuffer())).metadata()
    assert.ok(info.width&&info.height)
  }
  const result={mode:'read-only-staging',pages:urls.size,images:images.size,passed:true}
  if(process.env.SOCIAL_METADATA_RESULTS)fs.writeFileSync(process.env.SOCIAL_METADATA_RESULTS,JSON.stringify(result,null,2)+'\n')
  console.log(JSON.stringify(result))
}
main().catch(error=>{console.error(error.message.replace(/https?:\/\/\S+/g,'[public URL]'));process.exitCode=1})
