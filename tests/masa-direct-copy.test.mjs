import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {landingPriceLabel} from '../landing/site.ts'
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8')
const json=p=>JSON.parse(read('content/'+p+'.json'))
const refund='אם המחזור לא ייפתח, התשלום יוחזר במלואו.'
test('approved direct copy is byte-exact and repeated in paid/template only',()=>{
 assert.equal(json('masa-direct-approved-copy').refundLine,refund)
 assert.equal(json('masa-short-approved-copy').faqDatesAnswer,"שלב א' עולה 360 ₪, ושלב ב' עולה 360 ₪ למי שסיים את שלב א'. המחזור נפתח ביום ראשון, 17.1, וההרשמה פתוחה עכשיו בתשלום. "+refund)
 const payment=json('masa-payment-approved-copy')
 assert.equal(payment.return.paid.body,'ההשתתפות שלך בקורס אושרה. '+refund)
 assert.ok(payment.confirmation.body.includes(refund))
 assert.ok(payment.confirmation.body.includes('כל ערב בשעה 21:00, אונליין בגוגל מיט'))
 for(const state of ['pending','review','failed'])assert.ok(!payment.return[state].body.includes(refund))
 assert.equal(json('journey-copy').faqAnnouncedConsent,'לחיצה על ״שמרו לי מקום״ מובילה לאישור קצר ומשם לתשלום.')
 assert.equal(landingPriceLabel,'360 ₪')
})
test('legacy Masa waitlist redirects before page/CMS/feature gates',()=>{
 assert.match(read('next.config.mjs'),/source: '\/courses\/masa-banishima\/waitlist', destination: '\/courses\/masa-banishima', statusCode: 308/)
})
