import {bindMasaCancellationPolicy} from '../content/masa-cancellation-copy.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {renderMasaPaymentEmail,masaEmailDate,masaReturnCopy} from '../journey/payment-copy.ts'
const copy=JSON.parse(readFileSync(new URL('../content/masa-payment-approved-copy.json',import.meta.url),'utf8'))
test('approved payment templates bind verbatim, Hebrew Jerusalem winter/summer dates at 21:00, greeting fallback and HTML escaping',()=>{
 for(const startsAt of ['2027-02-01T19:00:00Z','2027-07-01T18:00:00Z'])for(const kind of ['opening','confirmation'])for(const firstName of ['Synthetic <name>','',undefined]){
  const input={firstName,courseTitle:'Synthetic & course',startsAt,priorityExpiresAt:'2027-01-03T19:00:00Z',link:'https://example.invalid/courses/masa-banishima/consent'}
  const expected=bindMasaCancellationPolicy(copy[kind].body).replace('היי {{firstName}},',firstName?'היי '+firstName+',':'היי,').replaceAll('{{courseTitle}}',input.courseTitle).replaceAll('{{startsAt}}',masaEmailDate(startsAt)).replaceAll('{{priorityExpiresAt}}',masaEmailDate(input.priorityExpiresAt)).replaceAll('{{paymentLink}}',input.link).replaceAll('{{courseLink}}',input.link)
  const result=renderMasaPaymentEmail(kind,input)
  assert.equal(result.text,expected);assert.equal(result.subject,copy[kind].subject.replace('{{courseTitle}}',input.courseTitle))
  assert.match(result.text,/21:00/);assert.match(masaEmailDate(startsAt),/[א-ת]/);assert.doesNotMatch(result.text,/TEST|\{\{/);assert.doesNotMatch(result.html,/<name>/)
  assert.match(result.html,/lang="he" dir="rtl"/)
 }
 assert.doesNotMatch(copy.opening.body,/קדימות|priorityExpiresAt/)
 assert.doesNotThrow(()=>renderMasaPaymentEmail('opening',{courseTitle:'Synthetic',startsAt:'2027-01-17T19:00:00Z',link:'https://example.invalid'}))
 assert.deepEqual(masaReturnCopy,{...copy.return,paid:{...copy.return.paid,body:bindMasaCancellationPolicy(copy.return.paid.body)}})
})

test('both HTML payment templates retain escaped clickable targets and exact plain text',async()=>{
 const {Window}=await import('happy-dom'),window=new Window()
 try{
  for(const [kind,path] of [['opening','consent'],['confirmation','learn']]){
   const link='https://example.invalid/'+path+'?a=1&b="quoted"&c=<tag>'
   const result=renderMasaPaymentEmail(kind,{firstName:'Synthetic <name>',courseTitle:'Synthetic & course',startsAt:'2027-02-01T19:00:00Z',priorityExpiresAt:'2027-01-03T19:00:00Z',link})
   window.document.write(result.html)
   const anchors=window.document.querySelectorAll('a')
   assert.equal(anchors.length,1)
   assert.equal(anchors[0].getAttribute('href'),link)
   assert.equal(anchors[0].textContent,link)
   assert.match(result.html,/href="https:\/\/example.invalid\/.*&amp;b=&quot;quoted&quot;&amp;c=&lt;tag&gt;"/)
   assert.ok(result.text.includes('\n'+link+'\n'))
   assert.doesNotMatch(result.text,/<a |&amp;|&quot;|&lt;/)
   assert.equal(window.document.querySelectorAll('tag, name').length,0)
   window.document.body.innerHTML=''
  }
 }finally{await window.happyDOM.close()}
})


test('confirmation stores the exact public cancellation address unmasked immediately after the policy', () => {
  const address = ['the','digital','reality','space'].join('.') + '@' + 'gmail.com'
  const line = 'לביטול כתבו ל-' + address + '.'
  assert.equal(copy.confirmation.body.split('\n').find(value => value.startsWith('לביטול כתבו ל-')), line)
  assert.ok(copy.confirmation.body.includes('{{cancellationPolicy}}\n' + line))
  const rendered = renderMasaPaymentEmail('confirmation', {courseTitle:'Synthetic', startsAt:'2027-01-17T19:00:00Z', link:'https://example.invalid'})
  assert.ok(rendered.text.includes(line))
  assert.ok(rendered.html.includes(line))
  assert.ok(!line.includes('*'))
})
