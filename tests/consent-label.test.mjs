import {test} from 'node:test'
import assert from 'node:assert/strict'
import {consentCheckboxLabel,fullConsentWording} from '../landing/consent-label.ts'
test('legacy consent remains byte-for-byte unchanged',()=>{
 for(const checkboxLabel of [undefined,'','   ']){
  const p={wording:'Approved body\nSecond line',checkboxLabel}
  assert.equal(consentCheckboxLabel(p),p.wording)
  assert.equal(fullConsentWording(p),p.wording)
 }
})
test('separate label preserves full body and label as evidence',()=>{
 const p={wording:'Approved body\nSecond line',checkboxLabel:'Approved label'}
 assert.equal(consentCheckboxLabel(p),'Approved label')
 assert.equal(fullConsentWording(p),'Approved body\nSecond line\n\nApproved label')
})
