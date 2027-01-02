import {bindMasaCancellationPolicy} from '../content/masa-cancellation-copy.ts'
import {masaReturnCopy,renderMasaPaymentEmail} from '../journey/payment-copy.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {landingPriceLabel} from '../landing/site.ts'
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8')
const json=p=>JSON.parse(read('content/'+p+'.json'))
const refund='אפשר לבטל ולקבל החזר מלא עד תחילת המחזור, ואחרי שהוא נפתח אין החזר. אם המחזור לא ייפתח, התשלום יוחזר במלואו.'
const channel='לביטול כתבו ל-the.digital.reality.space@gmail.com.'
test('approved direct copy is byte-exact and cancellation channel appears in paid and confirmation',()=>{
 assert.equal(json('masa-direct-approved-copy').refundLine,refund)
 assert.equal(bindMasaCancellationPolicy(json('masa-short-approved-copy').faqDatesAnswer),"שלב א' עולה 360 ₪, ושלב ב' עולה 360 ₪ למי שסיים את שלב א'. המחזור נפתח ביום ראשון, 17.1, וההרשמה פתוחה עכשיו בתשלום. "+refund)
 const payment=json('masa-payment-approved-copy')
 assert.equal(masaReturnCopy.paid.body,'ההשתתפות שלך בקורס אושרה. '+refund+' '+channel)
 assert.ok(bindMasaCancellationPolicy(payment.confirmation.body).includes(refund))
 assert.ok(payment.confirmation.body.includes('כל ערב בשעה 21:00, אונליין בגוגל מיט'))
 for(const state of ['pending','review','failed'])assert.ok(!payment.return[state].body.includes(refund))
 const email=renderMasaPaymentEmail('confirmation',{firstName:'Synthetic',courseTitle:'Synthetic',startsAt:'2027-01-17T19:00:00Z',link:'https://example.invalid/learn'})
 assert.ok(email.text.includes(refund));assert.ok(email.html.includes(refund))
 assert.ok(email.text.includes(refund+'\n'+channel))
 assert.ok(email.html.includes(refund+'<br>'+channel))
 for(const text of [json('masa-direct-approved-copy').refundLine,bindMasaCancellationPolicy(json('masa-short-approved-copy').faqDatesAnswer)])assert.ok(!text.includes(channel))
 assert.equal(json('journey-copy').faqAnnouncedConsent,'לחיצה על ״שמרו לי מקום״ מובילה לאישור קצר ומשם לתשלום.')
 assert.equal(landingPriceLabel,'360 ₪')
})
test('legacy Masa waitlist redirects before page/CMS/feature gates',()=>{
 assert.match(read('next.config.mjs'),/source: '\/courses\/masa-banishima\/waitlist', destination: '\/courses\/masa-banishima', statusCode: 308/)
})
