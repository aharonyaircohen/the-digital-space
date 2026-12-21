import assert from 'node:assert/strict'
import test from 'node:test'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {metadataForContent, socialText, siteOrigin, canonicalURL, socialMetadataHTML} from '../site/seo.ts'
import {safePublicImage} from '../site/social-image.ts'
import {publicSystemContent, manualDemoDescription} from '../content/public-system-content.ts'
const base = {path:'/water',title:'מים',robots:{index:false,follow:false}}
for (const [label,fields,expected] of [
 ['SEO',{seo:{description:'SEO'},description:'Document',lead:'Lead',publicBody:'Body'},'SEO'],
 ['description',{description:'Document',lead:'Lead',publicBody:'Body'},'Document'],
 ['lead',{lead:'Lead',publicBody:'Body'},'Lead'],
 ['body',{publicBody:'<p>Body &amp; text</p>'},'Body & text'],
 ['title',{seo:{description:'  '},description:' '},'מים'],
]) test(`description precedence ${label}`,()=>assert.equal(metadataForContent({...base,...fields}).description,expected))
test('one complete normalized owner preserves parity, article date and robots',()=>{
 const m=metadataForContent({...base,title:'<b>מים &amp; גוף</b>',type:'article',publishedTime:'2026-01-01',image:{url:'/images/systems/manual-ro-vortex-hero-v3.jpg',width:1024,height:1024,alt:'מערכת'}})
 assert.deepEqual(m.title,{absolute:'מים & גוף'});assert.equal(m.openGraph.title,m.title.absolute)
 assert.equal(m.openGraph.description,m.twitter.description);assert.equal(m.openGraph.images[0].url,m.twitter.images[0].url)
 assert.equal(m.openGraph.locale,'he_IL');assert.equal(m.twitter.card,'summary_large_image')
 assert.equal(m.openGraph.type,'article');assert.equal(m.openGraph.publishedTime,'2026-01-01T00:00:00.000Z')
 assert.equal(m.openGraph.images[0].width,1024);assert.deepEqual(m.robots,base.robots)
 assert.equal(m.alternates.canonical,m.openGraph.url)
})
test('brand fallback is unique and actual versioned photo matches supplied bytes',()=>{
 const m=metadataForContent(base);assert.ok(m.openGraph.images[0].url.endsWith('/images/social/brand-default.jpg'))
 const bytes=readFileSync(new URL('../public/images/systems/manual-ro-vortex-hero-v3.jpg',import.meta.url))
 assert.equal(createHash('sha256').update(bytes).digest('hex'),'919650216ee760c86f916f3c5004cc8e8c32d10808650d5860ed4698c2f13f78')
})
test('configured images never silently hide behind fallback',()=>{
 for(const image of ['//evil.test/p.jpg','https://evil.test/p.jpg','/images/../p.jpg','/images/%2e%2e/p.jpg','/api/media/file/private.jpg','data:image/png;base64,AA','https://images.unsplash.com/p.jpg?token=x','https://a:b@images.unsplash.com/p.jpg','/images/a.jpg?token=x','/admin/api/site-article-media/file/photo.jpg?prefix=private','/admin/api/site-article-media/file/photo.jpg?prefix=articles&token=x']) {
  assert.equal(safePublicImage(image),false,image)
  assert.throws(()=>metadataForContent({...base,seo:{image}}),/Invalid configured/,image)
 }
 for(const image of ['/images/systems/manual-ro-vortex-hero-v3.jpg','https://images.unsplash.com/photo-1?auto=format&w=1200','/admin/api/site-article-media/file/photo.jpg','/admin/api/site-article-media/file/photo.jpg?prefix=articles']) assert.equal(safePublicImage(image),true,image)
})
test('SEO image wins actual hero; description graphemes and markup normalize',()=>{
 const m=metadataForContent({...base,seo:{image:'https://images.pexels.com/photos/1/photo.jpeg'},image:{url:'/images/hero.jpg'},description:'מים '.repeat(100)})
 assert.equal(m.openGraph.images[0].url,'https://images.pexels.com/photos/1/photo.jpeg')
 assert.ok([...new Intl.Segmenter('he',{granularity:'grapheme'}).segment(m.description)].length<=200)
 assert.equal(socialText('<script>secret</script><p>מים&nbsp; &#x5d0; **גוף**</p>'),'מים א גוף')
 assert.equal(socialText({root:{children:[{text:'מים'},{text:'גוף'}]}}),'מים גוף')
})
test('origin is configured only, strict and canonical removes nonidentity query values',()=>{
 const before={SERVER_URL:process.env.SERVER_URL,NEXT_PUBLIC_SERVER_URL:process.env.NEXT_PUBLIC_SERVER_URL}
 try {
  for(const origin of ['https://staging.example.invalid','http://127.0.0.1:8945']) {process.env.SERVER_URL=origin;assert.equal(siteOrigin(),origin);assert.equal(canonicalURL('/water?token=private&utm_source=test#x'),origin+'/water')}
  for(const origin of ['','not-url','http://public.test','https://user:pass@public.test','https://public.test/path','https://public.test?x=1']){process.env.SERVER_URL=origin;assert.throws(siteOrigin)}
  process.env.SERVER_URL='https://public.test'
  for(const path of ['//evil.test','https://evil.test','/../secret','/a/./b','/a\\b','/a/%2e%2e/b'])assert.throws(()=>canonicalURL(path))
 } finally {for(const [key,value] of Object.entries(before)) if(value===undefined)delete process.env[key];else process.env[key]=value}
})
test('manual projection defeats stale CMS SEO while other systems pass through',()=>{
 const stale={title:'מערכת',description:'Old',image:'https://images.unsplash.com/old',article:'# Old',seo:{description:'Stale',image:'https://images.unsplash.com/old'}}
 const manual=publicSystemContent('manual-ro-vortex',stale)
 assert.equal(manual.image,'/images/systems/manual-ro-vortex-hero-v3.jpg');assert.equal(manual.seo.image,manual.image)
 assert.equal(manual.description,manualDemoDescription);assert.equal(manual.seo.description,manualDemoDescription)
 assert.match(manual.description,/מערכת הדגמה/);assert.match(manual.description,/כהדגמה של רעיון ולא כמוצר מאושר/)
 assert.equal(publicSystemContent('another-system',stale),stale)
})
test('HTML handler metadata escapes all attributes and never serializes input tokens',()=>{
 const html=socialMetadataHTML({...base,title:'מים " & גוף',path:'/emails/unsubscribe?token=private'})
 assert.ok(html.includes('מים &quot; &amp; גוף'));assert.ok(!html.includes('token='));assert.equal((html.match(/property="og:title"/g)||[]).length,1)
})

test('CMS publication validates pure image and text contracts, including partial published edits',async()=>{
 const {validatePublishedSocial}=await import('../site/social-publish.ts')
 const page={_status:'published',path:'/legal-fixture',title:'Legal',sections:[{type:'hero',title:'Legal',body:'Public body'}]}
 assert.equal(validatePublishedSocial('page',page),page)
 assert.throws(()=>validatePublishedSocial('page',{seo:{image:'https://evil.test/image.jpg'}},page),/Invalid configured/)
 assert.throws(()=>validatePublishedSocial('page',{title:' ',sections:[],seo:{title:' '}},page),/nonblank/)
 assert.deepEqual(validatePublishedSocial('page',{_status:'draft',seo:{image:'https://evil.test/image.jpg'}},page),{_status:'draft',seo:{image:'https://evil.test/image.jpg'}})
 assert.throws(()=>validatePublishedSocial('system',{_status:'published',slug:'generic',title:'System',image:'/api/media/file/private.jpg'}),/Invalid configured/)
 assert.throws(()=>validatePublishedSocial('article',{_status:'published',sourceId:17,title:'Article',seo:{image:'javascript:alert(1)'}}),/Invalid configured/)
})

test('visible body extraction excludes heading, navigation, scripts and image credits',async()=>{
 const {socialBodyText}=await import('../site/seo.ts')
 assert.equal(socialBodyText('# Document title\n\nVisible first paragraph.\n\nLater credit.'),'Visible first paragraph.')
 assert.equal(socialBodyText('<nav>Menu</nav><h1>Title</h1><p>Visible &amp; public.</p><figcaption>Credit</figcaption><script>secret</script>'),'Visible & public.')
 assert.equal(socialText('<p>one</p><p>two</p>'),'one two')
})

test('staging QA rejects other origins before making a request',async()=>{
 const {spawnSync}=await import('node:child_process')
 const result=spawnSync(process.execPath,['ops/qa/social-metadata.cjs'],{encoding:'utf8',env:{...process.env,SOCIAL_METADATA_REPO:process.cwd(),SOCIAL_METADATA_BASE_URL:'https://example.invalid'},timeout:10000})
 assert.notEqual(result.status,0);assert.match(result.stderr,/approved staging origin only/)
})
