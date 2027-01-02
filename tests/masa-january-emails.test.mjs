import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {masaCycle2Emails, masaWelcomeRecordingSentence} from '../emails/masa-cycle2.ts'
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

test('Business packet includes every complete new email, CTA and no intro-evening alternative', () => {
  const doc = readFileSync(new URL('../docs/copy/masa-2027-01-emails-before-after.md', import.meta.url), 'utf8')
  const plain = doc.replaceAll('**', '')
  for (const copy of [...masaCycle2Emails, ...approvedTemplates]) {
    assert.ok(plain.includes(copy.subject), copy.key)
    assert.ok(plain.includes(copy.body), copy.key)
    if (copy.ctaLabel) assert.ok(plain.includes(copy.ctaLabel + ': ' + copy.ctaUrl))
  }
  const confirmation = JSON.parse(readFileSync(new URL('../content/masa-payment-approved-copy.json', import.meta.url), 'utf8')).confirmation
  assert.ok(plain.includes(confirmation.subject))
  assert.ok(plain.includes(confirmation.body), 'complete payment confirmation including contact and signature')
  assert.match(doc.split('### אחרי')[0], /שמחים שהצטרפת ל\{\{courseTitle\}\}\./, 'historical welcome matches cited develop source')
  assert.match(doc, /ללא ערב מבוא/)
  assert.doesNotMatch(doc, /\[תאריך לאישור\]/)
  assert.doesNotMatch(doc, /לאישור Business: איך נשלח קישור המיט/)
  assert.match(doc, /2027-01-02 10:29/)
  assert.doesNotMatch(doc, /HOLD|ברכה ללא הקלטות|עד החלטת אהרון|להישאר paused/)
  assert.doesNotMatch(doc, /[\u2013\u2014]/)
})


test('January recordings use the same draft source status and retain the isolated welcome promise', () => {
  assert.match(byKey.welcome.body, /שמחים שהצטרפת לקורס \{\{courseTitle\}\}\./)
  assert.equal(masaWelcomeRecordingSentence, ', ובכל בוקר הקלטת המפגש של הערב הקודם')
  assert.ok(byKey.welcome.body.includes(masaWelcomeRecordingSentence))
  assert.ok(byKey.welcome.body.replace(masaWelcomeRecordingSentence, '').includes('שם יחכו לך פרטי המפגשים.'))
  for (let n = 1; n <= 7; n++) assert.equal(byKey[`day-${n}`].status ?? 'draft', byKey.welcome.status ?? 'draft')
  for (const template of masaCycle2Emails.filter(t => !/^day-/.test(t.key))) assert.notEqual(template.status, 'approved')
})

test('draft seeding keeps January recordings draft without overwriting approved or paused CMS records', async () => {
  const {seedDraftEmail} = await import('../emails/seed-draft.ts')
  for (const [email, status] of [[byKey['day-1'], 'draft'], [byKey.welcome, 'draft']]) {
    const calls = []
    const db = {query: async (sql, values) => {calls.push({sql, values}); return {rowCount: 0}}}
    assert.equal(await seedDraftEmail(db, 1, email), 'skipped')
    assert.equal(calls.length, 2)
    for (const call of calls) assert.equal(call.values[10], status)
    assert.match(calls[0].sql, /\$11/)
    assert.match(calls[1].sql, /status=\$11/)
    assert.match(calls[1].sql, /AND status='draft'/)
  }
})

test('payment-open and conversion types remain denied even with Masa delivery enabled', async () => {
  const {isAllowedEmailType, isEmailDeliveryAllowed, readEmailPolicy} = await import('../emails/policy.ts')
  const config = {...readEmailPolicy({EMAIL_ALLOWED_TYPES: 'enrollment-confirmation'}), masaEnabled: true}
  for (const type of ['payment-open', 'waitlist-conversion', 'conversion']) {
    assert.equal(isAllowedEmailType(config, type), false)
    assert.equal(isEmailDeliveryAllowed(config, {type, courseSlug: 'masa-banishima', templateKey: type, cohortId: 1}), false)
  }
})
