import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {build} from 'esbuild'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {Window} from 'happy-dom'
import {resolveLessonLink} from '../app/(learner)/_components/lesson-link-policy.ts'
import {prepareLessonResources, segmentLessonParagraph} from '../app/(learner)/_components/lesson-resources.ts'
import {loadPlan} from '../staging/chronic-dehydration-full-import.mjs'

const result = await build({stdin:{contents:"export {LessonBody} from './app/(learner)/_components/lesson-body.tsx'; export {LessonNavigation} from './app/(learner)/_components/lesson-navigation.tsx'",resolveDir:process.cwd()},bundle:true,write:false,platform:'node',mainFields:['module','main'],format:'cjs',external:['react','react-dom','react/jsx-runtime'],jsx:'automatic',logLevel:'silent'})
const bundledModule = {exports:{}}
new Function('module','exports','require',result.outputFiles[0].text)(bundledModule,bundledModule.exports,createRequire(import.meta.url))
const {LessonBody, LessonNavigation} = bundledModule.exports
const text = value => ({type:'text',version:1,text:value,format:0})
const link = (url, label='Resource', extra={}) => ({type:'link',version:1,children:[text(label)],fields:{url,linkType:'custom',...extra}})
const paragraph = (...children) => ({type:'paragraph',version:1,children})
const body = (...children) => ({root:{type:'root',version:1,children,direction:'rtl',format:'',indent:0}})
function inspect(data, assertions, title) {
  const html = renderToStaticMarkup(createElement(LessonBody,{body:data,title,framed:true}))
  const window = new Window()
  try {window.document.body.innerHTML=html; assertions(window.document,html)} finally {window.happyDOM.abort()}
}

test('lesson destinations accept HTTPS and internal references while rejecting unsafe/ambiguous values',()=>{
  const origin='https://preview.example.invalid'
  for(const href of ['https://arbitrary.example.invalid/path?q=1#x','https://youtu.be/cLZEEOZlTzo']) assert.equal(resolveLessonLink(href,origin).external,true)
  for(const href of ['/learn/4/20','#details','?q=1','../lesson','./lesson','lesson/20','https://gameofcreation.tech/learn/4','http://gameofcreation.tech/learn/4',origin+'/learn/4']) assert.equal(resolveLessonLink(href,origin).external,false,href)
  for(const href of [null,undefined,123,{},'', ' ',' javascript:alert(1)','javascript:alert(1)','data:text/html,test','vbscript:test','file:///tmp/test','blob:https://example.invalid/x','mailto:a@example.invalid','tel:+123','http://outside.invalid','//outside.invalid','https://user:pass@outside.invalid','https://user@outside.invalid','https://@outside.invalid','https://[bad','https:///outside.invalid','https:outside.invalid','https://outside.invalid\\x','/\\outside.invalid','java\nscript:test','https://outside.invalid/%0a','/x%zz']) assert.equal(resolveLessonLink(href,origin),null,String(href))
})

test('actual LessonBody renders the exact generated closing unit, once, with semantic safe cards',()=>{
  const unit=loadPlan().units[9], before=structuredClone(unit.body)
  inspect(unit.body,(doc,html)=>{
    const anchors=[...doc.querySelectorAll('a')]
    assert.deepEqual(anchors.map(a=>a.getAttribute('href')),['https://www.facebook.com/share/v/1BgDN6cGSn/','https://youtu.be/cLZEEOZlTzo'])
    assert.equal(doc.querySelectorAll('[data-lesson-resources]').length,1)
    assert.equal(doc.querySelectorAll('[data-lesson-resources] > li').length,2)
    for(const a of anchors){assert.equal(a.target,'_blank');assert.equal(a.rel,'noopener noreferrer');assert.ok(a.querySelector('bdi[dir="ltr"]'));assert.equal(a.querySelector('svg').getAttribute('aria-hidden'),'true')}
    assert.equal(doc.body.textContent.split('האם זיקנה היא מחלה').length-1,1)
    assert.doesNotMatch(doc.body.textContent,/https:\/\//)
    assert.doesNotMatch(html,/<p[^>]*>\s*<ul/)
    assert.equal(doc.querySelectorAll('a a').length,0)
  })
  assert.deepEqual(unit.body,before)
})

test('link and autolink enforce target policy, retain formatting, escape labels and fail closed for document refs',()=>{
  for(const type of ['link','autolink']) for(const newTab of [false,true]) {
    const node={...link('https://outside.invalid','<img src=x onerror=alert(1)> עברית English',{newTab}),type}
    inspect(body(paragraph(text('Prefix '),node,text(' suffix'))),(doc)=>{
      const a=doc.querySelector('a');assert.equal(a.target,'_blank');assert.equal(a.rel,'noopener noreferrer');assert.equal(a.textContent,'<img src=x onerror=alert(1)> עברית English');assert.equal(doc.querySelectorAll('img').length,0);assert.equal(doc.querySelectorAll('[data-lesson-resources]').length,0)
    })
    for(const href of ['/learn/4/20','#section','https://gameofcreation.tech/learn/4']) inspect(body(paragraph({...node,fields:{url:href,newTab,linkType:'custom'}})),doc=>{assert.equal(doc.querySelector('a').hasAttribute('target'),false)})
  }
  for(const fields of [{linkType:'internal',doc:{value:20}},{url:'javascript:alert(1)'},{url:'data:text/html,test'},{url:'http://outside.invalid'}]) inspect(body(paragraph({...link('unused','Retained'),fields})),doc=>{assert.equal(doc.querySelectorAll('a').length,0);assert.match(doc.body.textContent,/Retained/)})
  inspect(body(paragraph(text('See '),link('https://outside.invalid/secret?q=x','https://outside.invalid/secret?q=x'))),doc=>{assert.equal(doc.querySelector('a').textContent,'outside.invalid');assert.equal(doc.querySelector('a bdi').dir,'ltr')})
})

test('logical lines become adjacent cards while surrounding prose, lists and unknown blocks keep order and input',()=>{
  const br={type:'linebreak',version:1}
  const input=body(paragraph(text('Intro'),br,link('https://a.invalid','Named title'),br,{...link('https://b.invalid','https://b.invalid/path'),type:'autolink'}),paragraph(link('https://c.invalid','Third')),paragraph(text('Sentence '),link('https://d.invalid','inline'),text(' remains.')), {type:'list',children:[{type:'listitem',children:[link('https://e.invalid')]}]}, {type:'unknown',children:[paragraph(link('https://f.invalid'))]})
  const before=structuredClone(input), prepared=prepareLessonResources(input)
  assert.deepEqual(input,before)
  assert.deepEqual(prepared.root.children.map(n=>n.type),['paragraph','lesson-resources','paragraph','list','unknown'])
  assert.deepEqual(prepared.root.children[1].resources.map(r=>r.title),['Named title','b.invalid','Third'])
  assert.deepEqual(prepared.root.children.slice(-2),input.root.children.slice(-2))
  assert.equal(segmentLessonParagraph([text(' '),link('https://a.invalid'),text(' ')]).at(0).kind,'resources')
  assert.equal(segmentLessonParagraph([link('/learn/4/20')]).at(0).kind,'prose')
  const separated=prepareLessonResources(body(paragraph(link('https://a.invalid')),paragraph(text('Between')),paragraph(link('https://b.invalid'))))
  assert.deepEqual(separated.root.children.map(n=>n.type),['lesson-resources','paragraph','lesson-resources'])
})

test('nested authored links never create nested anchors; formatting and URL-prefixed prose survive',()=>{
  const nested={...link('https://outside.invalid','Outer'),children:[text('Outer '),link('https://inner.invalid','Inner')]}
  inspect(body(paragraph(text('Prefix '),nested)),(doc,html)=>{assert.equal(doc.querySelectorAll('a').length,1);assert.equal(doc.querySelector('a').textContent,'Outer Inner');assert.doesNotMatch(html,/<a[^>]*>[^<]*<a/)})
  inspect(body(paragraph(text('See '),link('https://outside.invalid','https://outside.invalid is the reference'))),doc=>assert.equal(doc.querySelector('a').textContent,'https://outside.invalid is the reference'))
})

test('serialized resource descriptors are validated at the final anchor boundary without input mutation',()=>{
  const invalid={type:'lesson-resources',version:1,resources:[{href:'javascript:alert(1)',title:'Blocked'},{href:'http://outside.invalid',title:'Blocked'},{href:'/learn/4/20',title:'Not external'},null]}
  inspect(body(invalid),doc=>assert.equal(doc.querySelectorAll('a').length,0))
  inspect(body({type:'lesson-resources',version:1}),doc=>assert.equal(doc.querySelectorAll('a').length,0))
  const authored={type:'lesson-resources',version:1,resources:[{href:'https://outside.invalid/path',title:'Reference',hostname:'untrusted-label.invalid'}]}
  const input=body(authored,paragraph(link('https://second.invalid','Next'))),before=structuredClone(input)
  inspect(input,doc=>{assert.equal(doc.querySelectorAll('[data-lesson-resources] a').length,2);assert.equal(doc.querySelector('bdi').textContent,'outside.invalid')})
  assert.deepEqual(input,before)
})


test('lesson navigation omits unavailable directions at both ends and for a single lesson',()=>{
  const lessons=[{id:19,title:'שיעור 19'},{id:20,title:'שיעור 20'}]
  for(const [currentId,rows,expected] of [[19,lessons,['השיעור הבא','חזרה לעמוד הקורס']],[20,lessons,['השיעור הקודם','חזרה לעמוד הקורס']],[19,[lessons[0]],['חזרה לעמוד הקורס']]]) {
    const window=new Window()
    try {
      window.document.body.innerHTML=renderToStaticMarkup(createElement(LessonNavigation,{courseId:4,currentId,lessons:rows}))
      assert.deepEqual([...window.document.querySelectorAll('nav a')].map(a=>a.textContent),expected)
      assert.equal(window.document.querySelectorAll('button').length,0)
    } finally {window.happyDOM.abort()}
  }
})


test('closing unit renderer omits its repeated title while preserving source and resources',()=>{
  const unit=loadPlan().units[9], before=structuredClone(unit.body)
  inspect(unit.body,doc=>{
    assert.equal(doc.querySelectorAll('h1,h2,h3,h4,h5,h6').length,0)
    assert.equal(doc.querySelectorAll('[data-lesson-resources] a').length,2)
    assert.equal(doc.body.textContent.includes(unit.title),false)
  },unit.title)
  assert.deepEqual(unit.body,before)
})
