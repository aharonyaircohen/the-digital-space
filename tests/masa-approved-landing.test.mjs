import {bindMasaCancellationPolicy} from '../content/masa-cancellation-copy.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {createRequire} from 'node:module'
const require=createRequire(import.meta.url),root=new URL('../',import.meta.url).pathname
const approved=JSON.parse(readFileSync(root+'content/masa-short-approved-copy.json','utf8'))
async function component(contents){
 const built=await require('esbuild').build({stdin:{contents,resolveDir:root+'/app/(landing)/courses/masa-banishima',loader:'tsx'},bundle:true,write:false,platform:'node',format:'cjs',packages:'external',jsx:'automatic',plugins:[{name:'render',setup(b){b.onLoad({filter:/experience\.tsx$/},()=>({contents:'export const LandingExperience=()=>null',loader:'js'}));b.onLoad({filter:/\.module\.css$/},()=>({contents:'export default {}',loader:'js'}))}}]})
 const mod={exports:{}};new Function('module','exports','require',built.outputFiles[0].text)(mod,mod.exports,require);return mod.exports.JourneyBody
}
test('approved short copy renders verbatim; unchanged non-open markup matches baseline; paid flow has refund notes',async()=>{
 const {createElement}=await import('react'),{renderToStaticMarkup}=await import('react-dom/server'),{Window}=await import('happy-dom')
 const file='app/(landing)/courses/masa-banishima/body.tsx',Current=await component(readFileSync(root+file,'utf8')+'\nexport {JourneyBody as default}'),baseline=readFileSync(root+'tests/fixtures/masa-landing-body-80a07af.tsx.txt','utf8')
 // Frozen narrow source from develop 80a07af5834e123f68a732ed3f2903af6413cc9c; no Git history needed in CI.
 assert.equal(createHash('sha256').update(baseline).digest('hex'),'ef07020a3b3759922978692c860618adbd2ef1118a2522386bf11bcd1724d7f1')
 const Baseline=await component(baseline)
 const copy=JSON.parse(readFileSync(root+'content/journey-copy.json','utf8')),window=new Window()
 try{
 for(const offering of [undefined,{state:'interest',datesAnnounced:false,cta:'/courses/masa-banishima/waitlist'},{state:'open',datesAnnounced:true},{state:'closed',datesAnnounced:false}]){
  const props={copy:{...copy,priceLabel:'360 ₪'},offering,shortLanding:false}
  if(offering && offering.state!=='open') assert.equal(renderToStaticMarkup(createElement(Current,props)),renderToStaticMarkup(createElement(Baseline,props)))
  else {
   window.document.body.innerHTML=renderToStaticMarkup(createElement(Current,props))
   for(const selector of ['#hero-registration-note','#details-registration-note','#faq details:nth-of-type(5) p']) {
    assert.ok(window.document.querySelector(selector).textContent.endsWith(copy.faqAnnouncedConsent+' '+JSON.parse(readFileSync(root+'content/masa-direct-approved-copy.json','utf8')).refundLine))
   }
  }
  window.document.body.innerHTML=renderToStaticMarkup(createElement(Current,{...props,shortLanding:true}))
  assert.equal(window.document.querySelector('#journey-title').innerHTML,approved.journeyTitleFirst+'<br><span>'+approved.journeyTitleSecond+'</span>')
  const answers=window.document.querySelectorAll('#faq details p')
  assert.equal(answers[2].textContent,approved.faqFollowingDayAnswer);assert.equal(answers[4].textContent,bindMasaCancellationPolicy(approved.faqDatesAnswer))
 }
 }finally{await window.happyDOM.close()}
})
