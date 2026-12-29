import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, mkdirSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {migrateLexicalGuillemets, hasLexicalGuillemets} from '../shared/emphasis-lexical.ts'
import {parseEmphasis, plainEmphasisText} from '../shared/emphasis.ts'
import {migrateGuillemetsEmphasis, guardEnvironment} from '../deployment/migrate-guillemets-emphasis.ts'
import {findGuillemets} from '../scripts/check-guillemets.mjs'
import {renderEmail, sampleVars} from '../emails/render.ts'
import {linkFixture} from './external-links-bundle.mjs'
const text = (value, format=0) => ({type:'text',version:1,text:value,format,detail:0,mode:'normal',style:''})
const body = children => ({root:{type:'root',version:1,direction:'rtl',format:'',indent:0,children:[{type:'paragraph',version:1,direction:'rtl',format:'',indent:0,children}]}})
const legacy = body([text('before «one '),{type:'link',version:1,fields:{url:'https://example.invalid/'},children:[text('two',2)]},text(' three» after')])

test('Lexical conversion spans links and text nodes, retains formatting and is idempotent',()=>{
 const original=structuredClone(legacy), result=migrateLexicalGuillemets(legacy)
 assert.ok(hasLexicalGuillemets(legacy));assert.deepEqual(legacy,original)
 assert.equal(result.counts.pairs,1);assert.equal(result.counts.guillemetsRemoved,2)
 const children=result.body.root.children[0].children
 assert.equal(children[0].text,'before ');assert.equal(children[1].format,1)
 assert.equal(children[2].children[0].format,3);assert.equal(children[2].fields.url,'https://example.invalid/')
 assert.ok(!hasLexicalGuillemets(result.body));assert.deepEqual(migrateLexicalGuillemets(result.body).body,result.body)
 assert.equal(migrateLexicalGuillemets(result.body).counts.guillemetsRemoved,0)
 assert.throws(()=>migrateLexicalGuillemets({root:{children:[text('x',-1)]}}),/FORMAT_INVALID/)
})
test('nested and malformed spans are counted without changing words',()=>{
 const result=migrateLexicalGuillemets(body([text('«a «b» c»')]))
 assert.equal(result.counts.pairs,2);assert.equal(result.body.root.children[0].children[0].text,'a b c')
 assert.equal(migrateLexicalGuillemets(body([text('x»')])).counts.unmatchedClose,1)
 assert.equal(migrateLexicalGuillemets(body([text('«x')])).counts.unmatchedOpen,1)
 assert.equal(plainEmphasisText('x «y» z'),'x y z');assert.deepEqual(parseEmphasis('«y»'),[{text:'y',emphasis:true}])
})
function poolFixture(value=legacy, conflict=false){
 let current=structuredClone(value);const statements=[]
 const query=async(sql,params)=>{
  statements.push(sql)
  if(sql.includes('information_schema'))return{rows:[{}]}
  if(sql.startsWith('SELECT id'))return{rows:[{id:101,updated_at:'2026-01-01',body:current}]}
  if(sql.startsWith('UPDATE')){if(!conflict)current=JSON.parse(params[0]);return{rows:[],rowCount:conflict?0:1}}
  return{rows:[]}
 }
 return{query,connect:async()=>({query,release(){}}),statements,get body(){return current}}
}
const env={APP_ENV:'local',DATABASE_URL:'postgres://fixture@127.0.0.1:55492/fixture',EMAIL_SENDING_ENABLED:'false',GUILLEMETS_APPLY_CONFIRM:'tasks-102'}
test('migration dry run, apply twice, malformed abort, confirmation and concurrent rollback',async()=>{
 const pool=poolFixture(), logs=[]
 await migrateGuillemetsEmphasis(pool,{apply:false,log:x=>logs.push(x)})
 assert.ok(hasLexicalGuillemets(pool.body));assert.ok(!pool.statements.some(x=>x.startsWith('UPDATE')))
 assert.equal((await migrateGuillemetsEmphasis(pool,{apply:true,env,log(){}})).documentsChanged,1)
 assert.equal((await migrateGuillemetsEmphasis(pool,{apply:true,env,log(){}})).documentsChanged,0)
 assert.ok(logs.some(x=>x.documentId===101&&x.pairs===1))
 const conflict=poolFixture(legacy,true)
 await assert.rejects(migrateGuillemetsEmphasis(conflict,{apply:true,env,log(){}}),/CONCURRENT_EDIT/)
 assert.ok(conflict.statements.includes('ROLLBACK'));assert.ok(!conflict.statements.includes('COMMIT'))
 const invalid=poolFixture(body([text('«unclosed')]))
 await assert.rejects(migrateGuillemetsEmphasis(invalid,{apply:true,env,log(){}}),/UNBALANCED/)
 assert.ok(!invalid.statements.some(x=>x.startsWith('UPDATE')))
 assert.throws(()=>guardEnvironment({apply:true,env:{APP_ENV:'production'}}),/CONFIRMATION/)
 assert.doesNotThrow(()=>guardEnvironment({apply:true,env:{...env,APP_ENV:'production'}}))
 assert.ok(!pool.statements.some(x=>/\b(?:DELETE|DROP|TRUNCATE|ALTER)\b/i.test(x)))
})
test('scanner covers public templates, import markdown and escaped forms; internal sources exempt',()=>{
 const root=mkdtempSync(join(tmpdir(),'t102-source-'))
 for(const dir of ['public','staging','tests','docs'])mkdirSync(join(root,dir))
 writeFileSync(join(root,'public','copy.html'),'«public»')
 writeFileSync(join(root,'staging','import.md'),'\\u00abimport\\u00bb')
 writeFileSync(join(root,'public','escaped.json'),'&laquo;copy&raquo;')
 writeFileSync(join(root,'tests','fixture.txt'),'«test»');writeFileSync(join(root,'docs','note.md'),'«doc»')
 assert.deepEqual(new Set(findGuillemets(root).map(x=>x.file)),new Set(['public/copy.html','public/escaped.json','staging/import.md']))
})
test('actual course body renderer emits semibold emphasis and zero guillemets before migration',async()=>{
 const fixture=await linkFixture();const html=fixture.renderEmphasisCourse(legacy)
 assert.doesNotMatch(html,/[«»]/);assert.match(html,/class="text-emphasis"/)
 assert.match(html,/two/);assert.match(html,/three/)
})
test('email quotes use inline 600, plain parts contain same words and HTML stays escaped',()=>{
 const result=renderEmail({subject:'«Subject»',body:'before «<script>word</script>» after',ctaLabel:'«Open»',ctaUrl:'https://example.invalid/'},sampleVars('«Course»'))
 assert.doesNotMatch(JSON.stringify(result),/[«»]/)
 assert.match(result.html,/font-weight:600/);assert.doesNotMatch(result.html,/<script>/)
 assert.equal(result.subject,'Subject');assert.match(result.text,/before <script>word<\/script> after/)
})

test('social metadata removes literal, named and padded numeric quotes after HTML sanitization',async()=>{
 const {socialText,metadataForContent}=await import('../site/seo.ts')
 for(const source of ['«Title»','&laquo;Title&raquo;','&#0171;Title&#0187;','&#x00AB;Title&#x00BB;'])assert.equal(socialText(source),'Title')
 const metadata=metadataForContent({path:'/water',title:'«Title»',description:'«Description»',image:{url:'/images/social/brand-default.jpg',alt:'«Image»'}})
 assert.doesNotMatch(JSON.stringify(metadata),/[«»]/);assert.equal(metadata.title.absolute,'Title');assert.equal(metadata.openGraph.images[0].alt,'Image')
})
test('source check recognizes padded decimal/hex entities and braced Unicode',()=>{
 const root=mkdtempSync(join(tmpdir(),'t102-escaped-'));mkdirSync(join(root,'public'))
 for(const source of ['&#0171;word&#0187;','&#x00AB;word&#x00BB;','\\u{00AB}word\\u{00BB}']){
  writeFileSync(join(root,'public/copy.html'),source);assert.ok(findGuillemets(root).some(x=>x.form==='escaped'),source)
 }
})
test('historical release heading preserves pre-existing bold on the unquoted prefix',async()=>{
 const {releaseLessonBody}=await import('../deployment/chronic-dehydration-76-body.ts')
 const result=releaseLessonBody(body([text('שיעור 6: התייבשות תוך־תאית ו«בצורת תאית»',1)]),6)
 assert.ok(result.root.children[0].children.every(node=>node.format===1))
})
test('actual referral and client confirmation render shared emphasis, never literal markers',async()=>{
 const fixture=await linkFixture();const html=fixture.renderEmphasisSurfaces()
 assert.doesNotMatch(html,/[«»]|\*\*/);assert.match(html,/class="text-emphasis"/);assert.match(html,/>Success</)
})

test('current pinned Markdown seed and historical legacy bodies both release idempotently',async()=>{
 const {loadChronicDehydrationPlan}=await import('../deployment/chronic-dehydration-source.mjs')
 const {releaseLessonBody}=await import('../deployment/chronic-dehydration-76-body.ts')
 for(const[index,unit]of loadChronicDehydrationPlan().units.entries()){
  const original=structuredClone(unit.body), first=releaseLessonBody(unit.body,index+1)
  assert.deepEqual(unit.body,original);assert.deepEqual(releaseLessonBody(first,index+1),first)
  assert.ok(!hasLexicalGuillemets(first))
 }
})


test('source guard owns public, learner, email and CMS copy but excludes internal-only sources',()=>{
 const root=mkdtempSync(join(tmpdir(),'t102-boundary-'))
 const publicFiles=['site/copy.ts','app/(learner)/learn/page.tsx','landing/copy.ts',
  'app/(landing)/courses/[slug]/waitlist/page.tsx','app/(landing)/courses/masa-banishima/body.tsx',
  'app/(landing)/water/page.tsx','app/global-not-found.tsx',
  'app/global-error.tsx','app/emails/unsubscribe/copy.ts','staging/content/chronic-dehydration-1/lessons/01.md','staging/chronic-dehydration-disclaimer.mjs',
  'courses/copy.ts','content/course.json','public/page.html','emails/render.ts',
  'emails/templates/notice.html','deployment/seed-course.ts','staging/import-copy.md']
 const internalFiles=['admin/internal-label.ts','app/(payload)/admin/page.tsx',
  'site/admin/internal.ts','app/(landing)/admin/internal.ts','app/(landing)/infrastructure/config.ts',
  'infrastructure/config.ts','database/query.ts',
  'deployment/maintenance.ts','deployment/seed.sql','deployment/seed.sh',
  '.github/workflows/test.yml','emails/admin-copy.ts','emails/worker.ts',
  'docs/copy.md','tests/copy.ts']
 for(const file of [...publicFiles,...internalFiles]){
  const target=join(root,file);mkdirSync(join(target,'..'),{recursive:true})
  writeFileSync(target,file.endsWith('.ts')?'export const copy="«copy»"':'«copy»')
 }
 assert.deepEqual(new Set(findGuillemets(root).map(x=>x.file)),new Set(publicFiles))
})
test('internal comments are exempt without hiding adjacent public strings or changing line numbers',()=>{
 const root=mkdtempSync(join(tmpdir(),'t102-comments-'));mkdirSync(join(root,'site'))
 writeFileSync(join(root,'site/copy.tsx'),[
  '// «internal note»',
  '/* «internal block» */',
  'export const copy="«public»" // «trailing note»',
  'export const url="https://example.invalid/«path»"',
  'export const html=<div>{/* «JSX note» */}<span>«visible»</span></div>',
 ].join('\n'))
 assert.deepEqual(findGuillemets(root).map(x=>x.line),[3,4,5])
 writeFileSync(join(root,'site/copy.tsx'),'// «internal only»\nexport const copy="clean"\n/* «block only» */')
 assert.deepEqual(findGuillemets(root),[])
})

test('comment-looking JSX and template text remain visitor-facing source',()=>{
 const root=mkdtempSync(join(tmpdir(),'t102-jsx-'));mkdirSync(join(root,'site'))
 for(const source of [
  'export const node=<span>// «visible»</span>',
  'export const node=<span>/* «visible» */</span>',
  'export const text=`// «visible»`',
  'export const text=`prefix ${1} // «visible»`',
  'export const text="/* «visible» */"',
 ]){
  writeFileSync(join(root,'site/copy.tsx'),source)
  assert.ok(findGuillemets(root).some(x=>x.form==='literal'),source)
 }
})

test('standalone JSX expression comments are internal even beside clean visible text',()=>{
 const root=mkdtempSync(join(tmpdir(),'t102-jsx-comment-'));mkdirSync(join(root,'site'))
 for(const source of ['export const node=<p>{/* «internal» */}clean</p>',
  'export const node=<p>{/* «internal» */}</p>',
  'export const node=<p>{/* «internal» */ "clean"}</p>']){
  writeFileSync(join(root,'site/copy.tsx'),source)
  assert.deepEqual(findGuillemets(root),[],source)
 }
})
