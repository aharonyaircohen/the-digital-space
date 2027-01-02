import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {masaCycle2Emails} from '../emails/masa-cycle2.ts'
import {approvedTemplates, renderConversion} from '../conversion/templates.ts'
import {renderMasaPaymentEmail} from '../journey/payment-copy.ts'
import {isOpen, windowEnd} from '../emails/schedule.ts'

const byKey = Object.fromEntries(masaCycle2Emails.map(email => [email.key, email]))
const wall = date => new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
}).format(date)

test('all seven January evenings, reminders and next-day recordings keep Jerusalem wall time', () => {
  assert.equal(masaCycle2Emails.length, 17)
  for (let n = 1; n <= 7; n++) {
    const reminder = byKey[`reminder-${n}`], recording = byKey[`day-${n}`]
    assert.equal(wall(reminder.sendAt), `2027-01-${16 + n} 20:30`)
    assert.equal(wall(reminder.sendUntil), `2027-01-${16 + n} 21:00`)
    assert.equal(wall(recording.sendAt), `2027-01-${17 + n} 08:00`)
    assert.equal(wall(windowEnd(recording)), `2027-01-${17 + n} 20:00`)
    assert.equal(recording.sendUntil, undefined, 'preserve the existing 12-hour default window')
    assert.equal(isOpen(reminder, reminder.sendAt), true)
    assert.equal(isOpen(reminder, reminder.sendUntil), false)
    assert.match(reminder.body, /קישור Google Meet יישלח בקבוצת הוואטסאפ לפני כל ערב\./)
    assert.doesNotMatch(reminder.body, /https?:|\{\{[^}]*link|\{\{[^}]*zoom/i, 'session links are delivered only in WhatsApp')
  }
  assert.equal(wall(byKey['opening-survey'].sendAt), '2027-01-17 12:00')
  assert.equal(wall(byKey['opening-survey'].sendUntil), '2027-01-23 21:00')
  assert.equal(wall(byKey['closing-survey'].sendAt), '2027-01-24 12:00')
  assert.equal(wall(byKey['closing-survey'].sendUntil), '2027-01-31 12:00')
  assert.equal(wall(byKey.welcome.sendUntil), '2027-01-24 23:00')
  assert.equal(byKey.welcome.trigger, 'enrollment')
  assert.equal(byKey.welcome.sendAt, undefined)
})

test('affected source and rendered templates contain no Zoom or priority promise', () => {
  const payment = renderMasaPaymentEmail('opening', {
    courseTitle: 'מסע בנשימה', startsAt: '2027-01-17T19:00:00Z', link: 'https://example.invalid/consent',
  })
  const copies = [...masaCycle2Emails, ...approvedTemplates, payment]
  for (const kind of ['opening', 'reminder']) copies.push(renderConversion(kind, {
    courseTitle: 'מסע בנשימה', firstName: 'Synthetic', deadline: 'unused', link: 'https://example.invalid/consent',
  }))
  for (const copy of copies) assert.doesNotMatch(copy.subject + (copy.body ?? copy.text), /זום|zoom|קדימות/i)
  for (const copy of approvedTemplates) assert.doesNotMatch(copy.subject + copy.body, /חלון|48|תאריך\/שעה|מוקדמת|תיפתח לכולם|אפתח את ההרשמה/)
  assert.match(payment.text, /360 ₪/)
  assert.doesNotMatch(byKey.welcome.body, /ערב מבוא|6\.12/)
})

test('Business packet includes every complete new email, CTA and intro-evening alternatives', () => {
  const doc = readFileSync(new URL('../docs/copy/masa-2027-01-emails-before-after.md', import.meta.url), 'utf8')
  const plain = doc.replaceAll('**', '')
  for (const copy of [...masaCycle2Emails, ...approvedTemplates]) {
    assert.ok(plain.includes(copy.subject), copy.key)
    assert.ok(plain.includes(copy.body), copy.key)
    if (copy.ctaLabel) assert.ok(plain.includes(copy.ctaLabel + ': ' + copy.ctaUrl))
  }
  assert.match(doc, /ללא ערב מבוא/)
  assert.match(doc, /\[תאריך לאישור\]/)
  assert.doesNotMatch(doc, /לאישור Business: איך נשלח קישור המיט/)
  assert.doesNotMatch(doc, /[\u2013\u2014]/)
})
