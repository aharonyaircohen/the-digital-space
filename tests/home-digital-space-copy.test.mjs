import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {Window} from 'happy-dom'
import {homeDigitalSpaceCopy} from '../site/home-digital-space-copy.ts'
import {approvedHomePage} from '../site/home.ts'
import {normalizePublicText} from '../site/page-copy.ts'
import renderer from './home-digital-space-render.cjs'
import audit from '../ops/qa/home-digital-space-copy.cjs'
const fixture=JSON.parse(readFileSync(new URL('./fixtures/home-digital-space-approved.json',import.meta.url)))
const forbidden=/[\u2013\u2014]|\u05d1\u05e2\u05d9\u05d4|\u05de\u05e8\u05d7\u05d1\s+\u05d1\u05d8\u05d5\u05d7/u
function documentFor(html){const window=new Window();window.document.body.innerHTML=html;return window}

test('all 17 approved strings exactly match independent literal fixture and dated canonical blocks',()=>{
  assert.equal(Object.keys(fixture).length,17)
  assert.deepEqual(homeDigitalSpaceCopy,fixture)
  assert.equal(Object.isFrozen(homeDigitalSpaceCopy),true)
  assert.throws(()=>{homeDigitalSpaceCopy.T='altered'},TypeError)
  const doc=readFileSync(new URL('../docs/brand/digital-space-canonical-copy.md',import.meta.url),'utf8')
  assert.match(doc,/26\.12\.2026/)
  for(const [id,value] of Object.entries(fixture)){const block=doc.split('## '+id+'\n\n')[1].split('\n\n')[0];assert.equal(block.endsWith('\n')?block.slice(0,-1):block,value)}
  assert.doesNotMatch(JSON.stringify(fixture),forbidden)
  assert.doesNotMatch(readFileSync(new URL('../site/home-digital-space-copy.ts',import.meta.url),'utf8'),forbidden)
  for(const value of Object.values(fixture))assert.equal(normalizePublicText({body:value}).body,value)
})

test('projection is immutable, deterministic and idempotent including incomplete records and unknown fields',()=>{
  for(const sections of [[],[{type:'cards',anchor:'explore',title:'Existing',entries:null}],
    [{type:'hero',anchor:'space',title:'Old'}, {type:'cards',anchor:'latest-articles',title:'Articles'}, {type:'richText',anchor:'extra',title:'Existing',unknown:{value:1}}]]){
    const input={sections,unknown:{preserved:true}},before=structuredClone(input)
    const result=approvedHomePage(input)
    assert.deepEqual(input,before);assert.deepEqual(approvedHomePage(result),result)
    assert.deepEqual(result.unknown,before.unknown)
    assert.equal(new Set(result.sections.map(s=>s.id).filter(Boolean)).size,3)
    for(const section of result.sections)for(const entry of section.entries || [])assert.ok(entry.title,'synthetic entries retain required CMS titles without rendering card headings')
    for(const anchor of ['space-key','space-guidance','space-play'])assert.equal(result.sections.filter(s=>s.anchor===anchor).length,1)
    if(sections.some(s=>s.anchor==='extra'))assert.deepEqual(result.sections.at(-1),sections.at(-1))
  }
})

test('real route and loader render exact approved leaves; unchanged baseline covers every preserved public slot',async()=>{
  const current=await renderer.createHomeRenderer(), baseline=await renderer.createHomeRenderer({baseline:true})
  const before=structuredClone(current.input)
  for(const viewer of ['guest','learner','disabled','admin'])for(const notice of [undefined,'sent','error']){
    const result=await current.render({viewer,notice}),old=await baseline.render({viewer,notice})
    const win=documentFor(result.html), prior=documentFor(old.html)
    try{
      const evidence=audit.auditHome(win.document,fixture)
      assert.equal(evidence.introduced.length,17)
      assert.deepEqual(audit.preservedSlots(win.document),audit.preservedSlots(prior.document))
      assert.equal(win.document.querySelector('.site-hero .site-actions a').getAttribute('href'),viewer==='learner'?'/learn':'/courses')
      assert.equal(win.document.querySelector('.site-hero .site-actions a:last-child').getAttribute('href'),'/about')
      assert.equal(win.document.querySelectorAll('#explore .site-card').length,3)
      assert.equal(win.document.querySelectorAll('#catalog .site-card').length,2)
      assert.equal(win.document.querySelector('#fixture-editorial').textContent,'Existing editorialExisting source-owned text')
      const alias=await current.render({viewer,notice,route:'/home'})
      assert.equal(alias.main.replace('name="path" value="/home"','name="path" value="/"'),result.main)
      assert.deepEqual(alias.loaded,result.loaded)
      assert.equal(win.document.querySelector('.home-canonical-section a,.home-canonical-section button,.home-canonical-section [tabindex]'),null)
    }finally{await win.happyDOM.abort();await prior.happyDOM.abort()}
  }
  assert.deepEqual(current.input,before)
  const empty=documentFor((await current.render({empty:true})).html)
  try{audit.auditHome(empty.document,fixture);assert.equal(empty.document.querySelectorAll('#catalog .site-card,#latest-articles .site-card').length,0)}finally{await empty.happyDOM.abort()}
  await assert.rejects(current.render({missing:true}),/NEXT_NOT_FOUND/)
})

test('audit rejects changed words, hidden slogans and every prohibited public codepoint or phrase',async()=>{
  const current=await renderer.createHomeRenderer(),html=(await current.render()).html
  const mutations=[
    doc=>{doc.querySelector('#space-key .home-canonical-prose').textContent+=' altered'},
    doc=>{doc.querySelector('#space-key').setAttribute('aria-label','unapproved hidden slogan')},
    doc=>{const img=doc.createElement('img');img.alt='unapproved hidden slogan';doc.querySelector('#space-key').append(img)},
    ...['\u2013','\u2014','\u05d1\u05e2\u05d9\u05d4','\u05de\u05e8\u05d7\u05d1 \u05d1\u05d8\u05d5\u05d7'].flatMap(text=>[
      doc=>{doc.querySelector('#latest-articles h3').textContent=text},
      doc=>{doc.querySelector('#latest-articles a').setAttribute('title',text)},
    ]),
    doc=>{doc.querySelector('#latest-articles h3').innerHTML='<span>מרחב</span> <span>בטוח</span>'},
  ]
  for(const mutate of mutations){const win=documentFor(html);try{mutate(win.document);assert.throws(()=>audit.auditHome(win.document,fixture))}finally{await win.happyDOM.abort()}}
})
