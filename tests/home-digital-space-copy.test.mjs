import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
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
  assert.match(doc,/26\.12\.2026/);assert.equal(createHash('sha256').update(doc).digest('hex'),'6ecedb476a6abb2dff77c0095da1f6e0f21004c14d79916ca364f037f9c61d8a')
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
    assert.equal(new Set(result.sections.map(s=>s.id).filter(Boolean)).size,4)
    for(const section of result.sections)for(const entry of section.entries || [])assert.ok(entry.title,'synthetic entries retain required CMS titles without rendering card headings')
    for(const anchor of ['space','catalog','latest-articles','explore'])assert.equal(result.sections.filter(s=>s.anchor===anchor).length,1)
    assert.equal(result.sections.some(s=>s.anchor==='extra'),false)
  }
})

test('real route and loader render exact approved leaves; unchanged baseline covers every preserved public slot',async()=>{
  const current=await renderer.createHomeRenderer(), baseline=await renderer.createHomeRenderer({baseline:true})
  const before=structuredClone(current.input)
  for(const viewer of ['guest','learner','disabled','admin'])for(const notice of [undefined,'sent','error']){
    const result=await current.render({viewer,notice}),old=await baseline.render({viewer,notice})
    const win=documentFor(result.html), prior=documentFor(old.html)
    try{
      const evidence=audit.auditHome(win.document,fixture,result.sources)
      assert.equal(evidence.introduced.length,7)
      assert.deepEqual(audit.preservedSlots(win.document).filter(s=>['header','footer','preserved-shell'].includes(s[0])),audit.preservedSlots(prior.document).filter(s=>['header','footer','preserved-shell'].includes(s[0])))
      assert.equal(win.document.querySelector('.site-hero .site-actions a').getAttribute('href'),viewer==='learner'?'/learn':'/courses')
      assert.equal(win.document.querySelectorAll('.site-hero .site-actions a').length,1)
      assert.equal(win.document.querySelectorAll('#explore .site-card').length,3)
      assert.equal(win.document.querySelectorAll('#catalog .site-card').length,2)
      assert.equal(win.document.querySelector('#fixture-editorial,#fixture-updates'),null)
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
  const current=await renderer.createHomeRenderer(),result=await current.render(),html=result.html
  const mutations=[
    doc=>{doc.querySelector('#explore .home-canonical-sentence p').textContent+=' altered'},
    doc=>{doc.querySelector('#catalog h3 a').textContent='Unapproved title'},
    doc=>{doc.querySelector('#latest-articles').setAttribute('aria-label','unapproved hidden text')},
    doc=>{doc.querySelector('#latest-articles').append(doc.createTextNode('unapproved marketing text'))},
    doc=>{doc.querySelector('#explore').setAttribute('aria-label','unapproved hidden slogan')},
    doc=>{const img=doc.createElement('img');img.alt='unapproved hidden slogan';doc.querySelector('#explore').append(img)},
    ...['\u2013','\u2014','\u05d1\u05e2\u05d9\u05d4','\u05de\u05e8\u05d7\u05d1 \u05d1\u05d8\u05d5\u05d7'].flatMap(text=>[
      doc=>{doc.querySelector('#latest-articles h3').textContent=text},
      doc=>{doc.querySelector('#latest-articles a').setAttribute('title',text)},
    ]),
    doc=>{doc.querySelector('#latest-articles h3').innerHTML='<span>מרחב</span> <span>בטוח</span>'},
  ]
  for(const mutate of mutations){const win=documentFor(html);try{mutate(win.document);assert.throws(()=>audit.auditHome(win.document,fixture,result.sources))}finally{await win.happyDOM.abort()}}
})

 test('home caps follow source order, omit zero sections and preserve full long titles',async()=>{
  const current=await renderer.createHomeRenderer()
  for(const count of [0,1,7]){
    const title='Existing article title '.repeat(15)
    const result=await current.render({courseCount:count,articleCount:count,articleTitle:title})
    const win=documentFor(result.html)
    try{
      assert.equal(win.document.querySelectorAll('#catalog .site-card').length,Math.min(count,2))
      assert.equal(win.document.querySelectorAll('#latest-articles .site-card').length,Math.min(count,3))
      assert.equal(!!win.document.querySelector('#catalog'),count>0)
      assert.deepEqual([...win.document.querySelectorAll('#catalog .site-course-status')].map(e=>e.textContent),result.sources.catalog.slice(0,2).map(e=>e.statusLabel))
      assert.equal(!!win.document.querySelector('#latest-articles'),count>0)
      for(const heading of win.document.querySelectorAll('#latest-articles h3'))assert.equal(heading.textContent,title)
      assert.equal(win.document.querySelector('#catalog p,#catalog .site-card .site-button,#latest-articles p'),null)
    }finally{await win.happyDOM.abort()}
  }
})
