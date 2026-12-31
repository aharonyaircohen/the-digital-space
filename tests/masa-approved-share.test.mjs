import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {masaShare,masaShareHref} from '../waitlist/masa-share.ts'
const require=createRequire(import.meta.url)
test('share decodes exactly, including one newline, straight quotes and no trailing space',()=>{
 const expected='נרשמתי ל"מסע בנשימה": שבעה ערבים רצופים של עבודת נשימה עמוקה ועוצמתית בשידור חי. חשבתי שזה יכול להתאים גם לך. פרטים והרשמה:\nhttps://gameofcreation.tech/courses/masa-banishima'
 assert.equal(new URL(masaShareHref).searchParams.get('text'),expected)
 assert.equal(masaShare.message,expected);assert.ok(masaShareHref.includes('%0A'));assert.equal(masaShare.prompt,'יש מישהו קרוב שזה יכול להתאים לו?');assert.equal(masaShare.label,'שלחו לחבר בוואטסאפ')
})
test('share is an accessible secured external link only after Masa registration',async()=>{
 const result=await require('esbuild').build({stdin:{contents:`export {WaitlistForm} from './app/(landing)/courses/[slug]/waitlist/waitlist-form'`,resolveDir:new URL('../',import.meta.url).pathname,loader:'tsx'},bundle:true,write:false,platform:'node',format:'cjs',packages:'external',jsx:'automatic'})
 const mod={exports:{}};new Function('module','exports','require',result.outputFiles[0].text)(mod,mod.exports,require)
 const {createElement}=await import('react'),{renderToStaticMarkup}=await import('react-dom/server'),{Window}=await import('happy-dom'),window=new Window()
 try{
 for(const slug of ['masa-banishima','other'])for(const confirmed of [false,true]){
  window.document.body.innerHTML=renderToStaticMarkup(createElement(mod.exports.WaitlistForm,{slug,confirmed,confirmation:'Synthetic confirmation'}))
  const link=window.document.querySelector('a[href^="https://wa.me/"]')
  if(slug!=='masa-banishima'||!confirmed){assert.equal(link,null);continue}
  assert.equal(link.textContent,masaShare.label);assert.equal(link.target,'_blank');assert.equal(link.rel,'noopener noreferrer');assert.equal(link.closest('[dir]').dir,'rtl');assert.equal(new URL(link.href).searchParams.get('text'),masaShare.message)
 }
 }finally{await window.happyDOM.close()}
})
