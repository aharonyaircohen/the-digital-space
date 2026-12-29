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
test('scanner covers public templates, import markdown and escaped forms; only docs/tests exempt',()=>{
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
