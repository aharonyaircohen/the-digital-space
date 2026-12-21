import assert from 'node:assert/strict'
import test from 'node:test'
import {readFile,mkdtemp,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {publishedArticleHero,publishedImageReference} from '../site/social-assets.ts'
import {validatePublishedSocialAssets} from '../site/social-publish.ts'
const url='/admin/api/site-article-media/file/public.jpg'
const media={id:71,url,filename:'public.jpg',mimeType:'image/jpeg'}
const bytes=await readFile(new URL('../public/images/social/brand-default.jpg',import.meta.url))
const readers={mediaBytes:async()=>bytes}
function payloadFor(record=media,stored=bytes) {
 const calls=[]
 return {calls,db:{pool:{query:async()=>({rows:[{bytes:stored}]})}},find:async args=>{calls.push(args);assert.equal(args.overrideAccess,false);assert.equal(args.draft,false);assert.equal(args.depth,0);return {docs:record?[record]:[]}}}
}
test('numeric and populated article hero resolve through anonymous media owner and actual bytes',async()=>{
 for(const hero of [71,{id:71,url:'/fake-stale.jpg'}]) {
  const payload=payloadFor();assert.equal(await publishedArticleHero(hero,payload,readers),url)
  assert.equal(payload.calls[0].where.id.equals,71)
 }
})
test('PDF, missing, archived and unlisted article media fail publication instead of runtime',async()=>{
 for(const record of [{...media,mimeType:'application/pdf',url:'/admin/api/site-article-media/file/public.pdf'},null]) {
  await assert.rejects(publishedArticleHero(71,payloadFor(record),readers),/unavailable or not an image/)
 }
 // Public-media access excludes archived/unlisted records; neither an admin ID
 // nor a previously populated object may bypass the anonymous lookup.
 for(const hidden of ['archived','unlisted'])await assert.rejects(publishedArticleHero({id:71,url},payloadFor(null),readers),/unavailable/,hidden)
 await assert.rejects(publishedArticleHero({url},payloadFor(),readers),/identity/)
 await assert.rejects(publishedArticleHero(71,payloadFor(),{mediaBytes:async()=>Buffer.from('broken')}))
})
test('missing or corrupt local images and nonexistent media filenames block published edits',async()=>{
 await assert.rejects(publishedImageReference('/images/does-not-exist-review-probe.jpg',payloadFor()),/unavailable/)
 await assert.rejects(publishedImageReference('/admin/api/site-article-media/file/missing.jpg',payloadFor(null)),/unavailable/)
 const root=await mkdtemp(path.join(tmpdir(),'social-owned-asset-'))
 await import('node:fs/promises').then(fs=>fs.mkdir(path.join(root,'images')))
 await writeFile(path.join(root,'images','broken.jpg'),'not-image-bytes')
 await assert.rejects(publishedImageReference('/images/broken.jpg',payloadFor(),{publicRoot:root}),/invalid/)
 assert.equal(await publishedImageReference('/images/social/brand-default.jpg',payloadFor()),'/images/social/brand-default.jpg')
})
test('real publication hook resolves numeric hero and verifies stored bytes; draft never reads private media',async()=>{
 const doc={_status:'published',sourceId:17,title:'Article',body:'Public body',hero:71}
 assert.equal(await validatePublishedSocialAssets('article',doc,{},payloadFor()),doc)
 await assert.rejects(validatePublishedSocialAssets('article',doc,{},payloadFor({...media,mimeType:'application/pdf'})),/not an image/)
 await assert.rejects(validatePublishedSocialAssets('page',{_status:'published',path:'/legal',title:'Legal',seo:{image:'/images/missing-review.jpg'}},{},payloadFor()),/unavailable/)
 const draft={...doc,_status:'draft'}
 const payload=payloadFor();assert.equal(await validatePublishedSocialAssets('article',draft,{},payload),draft);assert.equal(payload.calls.length,0)
})

test('partial SEO group edits retain original image validation',async()=>{
 const original={_status:'published',path:'/legal',title:'Legal',seo:{image:'/images/missing-original.jpg'}}
 await assert.rejects(validatePublishedSocialAssets('page',{seo:{title:'Updated title'}},original,payloadFor()),/unavailable/)
})

test('final exported article picker composes image MIME and archive constraints',async()=>{
 const {SiteArticles}=await import('../site/articles.ts')
 const hero=SiteArticles.fields.find(field=>field.name==='hero')
 assert.deepEqual(hero.filterOptions,{and:[{archivedAt:{exists:false}},{mimeType:{contains:'image/'}}]})
})

test('transactional publication reads bytes from the same session and fails closed if it disappears',async()=>{
 const payload=payloadFor();payload.db.pool.query=()=>{throw Error('must not borrow a second connection')}
 payload.db.sessions={fixture:{db:{execute:async()=>({rows:[{bytes}]})}}}
 assert.equal(await publishedImageReference(url,payload,{request:{transactionID:'fixture'}}),url)
 await assert.rejects(publishedImageReference(url,payload,{request:{transactionID:'missing'}}),/transaction unavailable/)
})
