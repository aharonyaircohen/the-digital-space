import assert from 'node:assert/strict'
import test from 'node:test'
import {defaultSender, readEmailConfig, senderSettings} from '../emails/config.ts'
import {courseUrl, unsubscribeUrl, verifyUnsubscribe} from '../emails/links.ts'
import {masaCycle2Emails, masaSender, masaSurveyAfterOpensAt, zoomWhatsAppLine} from '../emails/masa-cycle2.ts'
import {brevoProvider, classifyNetworkError, emailProvider, logProvider} from '../emails/provider.ts'
import {contentProblems, firstName, renderEmail, sampleVars, unknownPlaceholders} from '../emails/render.ts'
import {isOpen, israelWinter, qualifies, windowEnd} from '../emails/schedule.ts'
import {allowedTestRecipients, isAllowedTestRecipient, readTestSendConfig, sendTestEmail as sendTestEmailWithEnv, testSendDisplayStatus, testSendFailedMessage, testSendProvider, testSendRateLimit, testSendSubjectPrefix, testSendUnknownMessage, testSendUnresolvedAfterMs} from '../emails/test-send.ts'
import {EmailTestSends} from '../emails/collections.ts'

const secret = 'synthetic-link-secret-0123456789abcdef'
const at = iso => new Date(iso)

test('email sending defaults off and validates its settings', () => {
  assert.deepEqual(readEmailConfig({}), {enabled: false, provider: 'log', allowlist: null})
  assert.throws(() => readEmailConfig({EMAIL_SENDING_ENABLED: 'yes'}), /true or false/)
  assert.throws(() => readEmailConfig({EMAIL_SENDING_ENABLED: 'true', SERVER_URL: 'https://x.invalid'}), /EMAIL_LINK_SECRET/)
  assert.throws(() => readEmailConfig({EMAIL_SENDING_ENABLED: 'true', EMAIL_LINK_SECRET: 'short', SERVER_URL: 'https://x.invalid'}), /32/)
  const dry = readEmailConfig({EMAIL_SENDING_ENABLED: 'true', EMAIL_LINK_SECRET: secret, SERVER_URL: 'https://x.invalid/'})
  assert.equal(dry.provider, 'log')
  assert.equal(dry.serverURL, 'https://x.invalid')
  assert.equal(emailProvider(dry).dryRun, true)
  const base = {EMAIL_SENDING_ENABLED: 'true', EMAIL_LINK_SECRET: secret, SERVER_URL: 'https://x.invalid', EMAIL_PROVIDER: 'brevo'}
  assert.throws(() => readEmailConfig(base), /BREVO_API_KEY/)
  const defaults = readEmailConfig({...base, BREVO_API_KEY: 'k'})
  assert.deepEqual(defaults.from, {email: 'masa@gameofcreation.tech', name: 'מסע בנשימה'})
  assert.equal(defaults.replyTo, 'the.digital.reality.space@gmail.com')
  assert.deepEqual(senderSettings({}), {from: {email: 'masa@gameofcreation.tech', name: 'מסע בנשימה'}, replyTo: 'the.digital.reality.space@gmail.com', warnings: []})
  const noReply = readEmailConfig({...base, BREVO_API_KEY: 'k', EMAIL_REPLY_TO: ''})
  assert.equal('replyTo' in noReply, false, 'an explicitly empty EMAIL_REPLY_TO sends without a reply-to')
  assert.equal(senderSettings({EMAIL_REPLY_TO: '  '}).replyTo, null)
  assert.throws(() => readEmailConfig({...base, BREVO_API_KEY: 'k', EMAIL_REPLY_TO: 'not-an-email'}), /EMAIL_REPLY_TO/)
  assert.deepEqual(masaSender, defaultSender)
  const overridden = readEmailConfig({...base, BREVO_API_KEY: 'k', EMAIL_FROM_ADDRESS: 'other@example.invalid', EMAIL_FROM_NAME: 'Other', EMAIL_REPLY_TO: 'reply@example.invalid'})
  assert.deepEqual([overridden.from, overridden.replyTo], [{email: 'other@example.invalid', name: 'Other'}, 'reply@example.invalid'])
  assert.throws(() => readEmailConfig({...base, BREVO_API_KEY: 'k', EMAIL_FROM_ADDRESS: 'not-an-email'}), /EMAIL_FROM_ADDRESS/)
  assert.throws(() => readEmailConfig({...base, SERVER_URL: 'http://x.invalid', BREVO_API_KEY: 'k', EMAIL_FROM_ADDRESS: 'course@example.invalid', EMAIL_FROM_NAME: 'Test'}), /https/)
  assert.equal(readEmailConfig({EMAIL_SENDING_ENABLED: 'true', EMAIL_LINK_SECRET: secret, SERVER_URL: 'http://127.0.0.1:8866'}).provider, 'log', 'http is allowed for the dry run only')
  const live = readEmailConfig({...base, BREVO_API_KEY: 'k', EMAIL_FROM_ADDRESS: 'course@example.invalid', EMAIL_FROM_NAME: 'Test', EMAIL_ALLOWLIST: ' A@Example.invalid ,b@example.invalid'})
  assert.deepEqual(live.allowlist, ['a@example.invalid', 'b@example.invalid'])
  assert.throws(() => readEmailConfig({EMAIL_ALLOWLIST: 'not-an-email'}), /ALLOWLIST/)
})

test('unsubscribe links are signed per learner and course', () => {
  const link = new URL(unsubscribeUrl('https://x.invalid', secret, 7, 3))
  assert.equal(link.pathname, '/emails/unsubscribe')
  assert.deepEqual(verifyUnsubscribe(secret, link.searchParams), {userId: 7, courseId: 3})
  link.searchParams.set('c', '4')
  assert.equal(verifyUnsubscribe(secret, link.searchParams), null)
  assert.equal(verifyUnsubscribe('another-synthetic-secret-0123456789', new URL(unsubscribeUrl('https://x.invalid', secret, 7, 3)).searchParams), null)
  assert.equal(verifyUnsubscribe(secret, new URLSearchParams('u=x&c=1&t=abc')), null)
  assert.equal(courseUrl('https://x.invalid', 3), 'https://x.invalid/learn/3')
})

test('rendering is RTL, escapes values and always carries the unsubscribe footer', () => {
  const vars = {...sampleVars('מסע <בדיקה>'), firstName: '<b>דנה</b>'}
  const email = renderEmail({subject: 'שלום {{firstName}}', body: 'שורה {{firstName}}\nשנייה\n\nקישור https://example.invalid/a', ctaLabel: 'כניסה', ctaUrl: '{{courseUrl}}'}, vars)
  assert.equal(email.subject, 'שלום <b>דנה</b>')
  assert.match(email.html, /<html lang="he" dir="rtl">/)
  assert.doesNotMatch(email.html, /<b>דנה<\/b>/)
  assert.match(email.html, /&lt;b&gt;דנה&lt;\/b&gt;/)
  assert.match(email.html, /<br>/)
  assert.match(email.html, /href="https:\/\/example.invalid\/a"/)
  assert.match(email.html, /href="https:\/\/example.invalid\/learn\/1"/)
  assert.match(email.html, /href="https:\/\/example.invalid\/emails\/unsubscribe"/)
  assert.match(email.text, /כניסה: https:\/\/example.invalid\/learn\/1/)
  assert.match(email.text, /להפסקת המיילים מהקורס: https:\/\/example.invalid\/emails\/unsubscribe/)
  const unsafe = renderEmail({subject: 's', body: 'b', ctaLabel: 'x', ctaUrl: 'javascript:alert(1)'}, sampleVars())
  assert.doesNotMatch(unsafe.html, /javascript:/)
  assert.equal(firstName('  נועה  כהן '), 'נועה')
  assert.equal(firstName(null), '')
  assert.equal(firstName('dana@example.invalid'), '')
  const anonymous = renderEmail({subject: 'שלום {{firstName}}!', body: 'היי {{firstName}},\nשורה'}, {...sampleVars(), firstName: ''})
  assert.equal(anonymous.subject, 'שלום!')
  assert.match(anonymous.text, /^היי,\nשורה/)
})

test('approval is blocked by missing details, unknown fields and broken buttons', () => {
  assert.deepEqual(contentProblems({subject: 'a', body: 'b {{courseTitle}}', ctaLabel: 'c', ctaUrl: '{{courseUrl}}'}), [])
  assert.equal(contentProblems({subject: 'a', body: 'זום: [[חסר: קישור]]'}).length, 1)
  assert.deepEqual(unknownPlaceholders('{{firstName}} {{zoom}} {{ zoom }}'), ['zoom'])
  assert.equal(contentProblems({subject: 'a', body: 'b', ctaLabel: 'c'}).length, 1)
  assert.equal(contentProblems({subject: 'a', body: 'b', ctaLabel: 'c', ctaUrl: 'not a url'}).length, 1)
  assert.equal(contentProblems({subject: '', body: ''}).length, 2)
})

test('send windows include late enrollees until they close', () => {
  const scheduled = {trigger: 'scheduled', sendAt: at('2026-12-07T10:00:00Z'), sendUntil: null, notBefore: null}
  assert.equal(windowEnd(scheduled).toISOString(), '2026-12-07T22:00:00.000Z')
  assert.equal(isOpen(scheduled, at('2026-12-07T09:59:00Z')), false)
  assert.equal(isOpen(scheduled, at('2026-12-07T10:00:00Z')), true)
  assert.equal(isOpen(scheduled, at('2026-12-07T22:00:00Z')), false)
  assert.equal(qualifies(scheduled, at('2026-12-07T15:00:00Z'), at('2026-12-07T15:05:00Z')), true)
  const welcome = {trigger: 'enrollment', sendAt: null, sendUntil: null, notBefore: at('2026-12-01T00:00:00Z')}
  assert.equal(qualifies(welcome, at('2026-11-30T00:00:00Z'), at('2026-12-02T00:00:00Z')), false)
  assert.equal(qualifies(welcome, at('2026-12-01T00:00:00Z'), at('2026-12-02T00:00:00Z')), true)
  assert.equal(israelWinter('2026-12-08', '08:00').toISOString(), '2026-12-08T06:00:00.000Z')
})

test('cycle 2 schedule matches the agreed dates and the approved copy', () => {
  const byKey = Object.fromEntries(masaCycle2Emails.map(email => [email.key, email]))
  assert.equal(masaCycle2Emails.length, 17)
  assert.equal(new Set(masaCycle2Emails.map(email => email.key)).size, 17)
  assert.equal(byKey.welcome.trigger, 'enrollment')
  assert.equal(byKey['opening-survey'].sendAt.toISOString(), '2026-12-07T10:00:00.000Z')
  assert.equal(byKey['day-1'].sendAt.toISOString(), '2026-12-08T06:00:00.000Z')
  assert.equal(byKey['day-7'].sendAt.toISOString(), '2026-12-14T06:00:00.000Z')
  assert.equal(byKey['day-3'].body, 'הקלטת מפגש מספר 3 מחכה לכם בקורס. נתראה הערב ב-21:00!')
  assert.equal(byKey['day-7'].body, 'הקלטת המפגש האחרון מחכה לכם בקורס.')
  assert.equal(byKey['reminder-1'].sendAt.toISOString(), '2026-12-07T18:30:00.000Z')
  assert.equal(byKey['reminder-7'].sendUntil.toISOString(), '2026-12-13T19:00:00.000Z')
  assert.equal(byKey['closing-survey'].sendAt.toISOString(), '2026-12-14T10:00:00.000Z')
  assert.match(byKey.welcome.body, /המפגשים החיים הם שבעה ערבים רצופים, מיום שני 7\.12 עד 13\.12, בשעה 21:00, בזום/)
  assert.match(byKey.welcome.body, /ב-6\.12 בשעה 20:00 מתקיים ערב מבוא חינמי בזום\. קישור הזום ישותף בקבוצת הוואטסאפ/)
  assert.match(byKey.welcome.body, /נתראה במפגש הקרוב/)
  assert.doesNotMatch(byKey.welcome.body, /הווטסאפ|נתראה במפגש הראשון|המפגשים החיים מתחילים/)
  assert.match(byKey['opening-survey'].body, /המפגש הראשון הוא ביום שני, 7\.12, בשעה 21:00/)
  assert.doesNotMatch(byKey['opening-survey'].body, /הערב בשעה 21:00/)
  assert.match(byKey['closing-survey'].body, /ועוזר לנו לשפר את המחזור הבא/)
  assert.doesNotMatch(byKey['closing-survey'].body, /להבין מה השתנה אצלך/)
  assert.equal(byKey['opening-survey'].ctaUrl, '{{courseUrl}}/survey')
  assert.equal(byKey['closing-survey'].ctaUrl, '{{courseUrl}}/survey')
  for (const email of masaCycle2Emails) {
    assert.doesNotMatch(email.body + (email.ctaUrl ?? ''), /smoove|vp4\.me|vp-fr/i)
    assert.doesNotMatch(email.subject + email.body + (email.ctaLabel ?? '') + (email.ctaUrl ?? ''), /\[\[|חסר: קישור הזום|הצטרפות למפגש/)
    assert.deepEqual(unknownPlaceholders(email.subject + email.body + (email.ctaUrl ?? '')), [])
    assert.deepEqual(contentProblems(email), [])
  }
  for (let n = 1; n <= 7; n++) {
    const reminder = byKey[`reminder-${n}`]
    assert.ok(reminder.body.includes(zoomWhatsAppLine))
    assert.equal(reminder.ctaLabel, undefined)
    assert.equal(reminder.ctaUrl, undefined)
  }
  assert.equal(masaSurveyAfterOpensAt.getTime(), byKey['closing-survey'].sendAt.getTime())
})

test('Brevo adapter sends RTL content with idempotency and unsubscribe headers and classifies outcomes', async () => {
  const config = {enabled: true, provider: 'brevo', apiKey: 'synthetic-key', from: {email: 'course@example.invalid', name: 'Course'}, allowlist: null}
  const calls = []
  const ok = brevoProvider(config, async (url, init) => { calls.push({url, init}); return new Response(JSON.stringify({messageId: '<m1@x>'}), {status: 201}) })
  const email = {...renderEmail({subject: 's', body: 'b'}, sampleVars()), to: {email: 'learner@example.invalid', name: 'L'}, unsubscribeUrl: 'https://x.invalid/u', tags: ['day-1'],
    idempotencyKey: '00000000-0000-4000-8000-000000000001'}
  assert.deepEqual(await ok.send(email), {ok: true, messageId: '<m1@x>'})
  const sent = JSON.parse(calls[0].init.body)
  assert.equal(calls[0].url, 'https://api.brevo.com/v3/smtp/email')
  assert.equal(calls[0].init.headers['api-key'], 'synthetic-key')
  assert.equal(sent.headers.idempotencyKey, email.idempotencyKey)
  assert.equal(sent.headers['List-Unsubscribe'], '<https://x.invalid/u>')
  assert.equal(sent.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click')
  assert.match(sent.htmlContent, /dir="rtl"/)
  assert.equal('replyTo' in sent, false, 'no replyTo field when the reply-to is empty')
  const withReply = brevoProvider({...config, replyTo: 'reply@example.invalid'}, async (url, init) => { calls.push({url, init}); return new Response('{}', {status: 201}) })
  await withReply.send(email)
  assert.deepEqual(JSON.parse(calls.at(-1).init.body).replyTo, {email: 'reply@example.invalid'})
  const status = (code, body = {}) => brevoProvider(config, async () => new Response(JSON.stringify(body), {status: code}))
  assert.deepEqual(await status(429).send(email), {ok: false, code: 'http_429', outcome: 'retry'})
  assert.deepEqual(await status(400).send(email), {ok: false, code: 'http_400', outcome: 'rejected'})
  assert.deepEqual(await status(500).send(email), {ok: false, code: 'http_500', outcome: 'unknown'})
  assert.deepEqual(await status(503).send(email), {ok: false, code: 'http_503', outcome: 'unknown'})
  assert.deepEqual(await status(400, {code: 'duplicate_parameter'}).send(email), {ok: true, messageId: null, note: 'duplicate_idempotency_key'})
  const failing = error => brevoProvider(config, async () => { throw error })
  const refused = Object.assign(new TypeError('fetch failed'), {cause: Object.assign(new Error('refused'), {code: 'ECONNREFUSED'})})
  assert.deepEqual(await failing(refused).send(email), {ok: false, code: 'connect_failed', outcome: 'retry'})
  const timeout = Object.assign(new Error('timed out'), {name: 'TimeoutError'})
  assert.deepEqual(await failing(timeout).send(email), {ok: false, code: 'timeout', outcome: 'unknown'})
  const reset = Object.assign(new TypeError('fetch failed'), {cause: Object.assign(new Error('reset'), {code: 'ECONNRESET'})})
  assert.deepEqual(await failing(reset).send(email), {ok: false, code: 'network_error', outcome: 'unknown'})
  assert.equal(classifyNetworkError(new Error('anything')).outcome, 'unknown')
})


const template = {
  id: 12, key: 'welcome', subject: 'שלום {{firstName}}', body: 'ברוכה הבאה ל{{courseTitle}}',
  ctaLabel: 'כניסה', ctaUrl: '{{courseUrl}}', courseId: 3, courseTitle: 'מסע בדיקה',
}
const admin = {id: 9, email: 'admin@example.invalid', name: 'Admin Fixture'}

const testSendEnv = {SERVER_URL: 'https://portal.test.invalid'}
const sendTestEmail = (options, env = testSendEnv) => sendTestEmailWithEnv(options, env)

function memoryStore({recent = 0, missing = false} = {}) {
  const audits = []
  return {
    audits,
    async loadTemplate(id) { return !missing && id === template.id ? template : null },
    async reserveAttempt(attempt) {
      if (recent + audits.length >= testSendRateLimit.max) return null
      audits.push({...attempt, status: 'pending', providerMessageId: null})
      return audits.length
    },
    async finalizeAttempt(id, status, providerMessageId) {
      const row = audits[id - 1]
      row.status = status
      row.providerMessageId = providerMessageId
    },
  }
}

test('test send defaults off and validates its settings independently of course sending', () => {
  assert.deepEqual(readTestSendConfig({}), {enabled: false, extraRecipients: []})
  assert.deepEqual(readTestSendConfig({EMAIL_TEST_SEND_ENABLED: 'false'}), {enabled: false, extraRecipients: []})
  assert.throws(() => readTestSendConfig({EMAIL_TEST_SEND_ENABLED: 'yes'}), /true or false/)
  // With the flag off the admin preview still calls this: malformed recipients never throw.
  assert.deepEqual(readTestSendConfig({EMAIL_TEST_RECIPIENTS: 'not-an-email'}), {enabled: false, extraRecipients: []})
  assert.deepEqual(readTestSendConfig({EMAIL_TEST_SEND_ENABLED: 'false', EMAIL_TEST_RECIPIENTS: 'not-an-email'}), {enabled: false, extraRecipients: []})
  assert.throws(() => readTestSendConfig({EMAIL_TEST_SEND_ENABLED: 'true', EMAIL_TEST_RECIPIENTS: 'not-an-email'}), /EMAIL_TEST_RECIPIENTS/)
  const on = readTestSendConfig({EMAIL_TEST_SEND_ENABLED: 'true', EMAIL_TEST_RECIPIENTS: ' A@Example.invalid ,b@example.invalid'})
  assert.deepEqual(on, {enabled: true, extraRecipients: ['a@example.invalid', 'b@example.invalid']})
  assert.equal(testSendProvider({}).dryRun, true)
  assert.equal(testSendProvider({EMAIL_PROVIDER: 'log', EMAIL_SENDING_ENABLED: 'false'}).dryRun, true)
  assert.throws(() => testSendProvider({EMAIL_PROVIDER: 'brevo'}), /BREVO_API_KEY/)
  const brevo = testSendProvider({EMAIL_PROVIDER: 'brevo', BREVO_API_KEY: 'k'})
  assert.equal(brevo.name, 'brevo')
  assert.equal(brevo.dryRun, false)
})

test('test send allows only the admin or EMAIL_TEST_RECIPIENTS and rejects everything else with 403', async () => {
  assert.deepEqual(allowedTestRecipients('Admin@Example.invalid', ['extra@example.invalid']),
    ['admin@example.invalid', 'extra@example.invalid'])
  assert.equal(isAllowedTestRecipient('ADMIN@example.invalid', 'admin@example.invalid', []), true)
  const store = memoryStore()
  const config = {enabled: true, extraRecipients: ['reviewer@example.invalid']}
  const denied = await sendTestEmail({config, store, provider: logProvider, input: {...{templateId: 12, admin}, to: 'other@example.invalid'}})
  assert.equal(denied.status, 403)
  assert.equal(store.audits.length, 0)
  const own = await sendTestEmail({config, store, provider: logProvider, input: {...{templateId: 12, admin}, to: 'Admin@Example.invalid'}})
  assert.equal(own.status, 200)
  const extra = await sendTestEmail({config, store, provider: logProvider, input: {...{templateId: 12, admin}, to: 'reviewer@example.invalid'}})
  assert.equal(extra.status, 200)
})

test('test send is 404 when the flag is off and does not write email-sends', async () => {
  const store = memoryStore()
  const off = await sendTestEmail({config: {enabled: false, extraRecipients: []}, store, provider: logProvider,
    input: {templateId: 12, to: admin.email, admin}})
  assert.equal(off.status, 404)
  assert.equal(store.audits.length, 0)
  const unset = await sendTestEmail({config: readTestSendConfig({}), store, provider: logProvider,
    input: {templateId: 12, to: admin.email, admin}})
  assert.equal(unset.status, 404)
  const sent = await sendTestEmail({config: {enabled: true, extraRecipients: []}, store, provider: logProvider,
    input: {templateId: 12, to: admin.email, admin}})
  assert.equal(sent.status, 200)
  assert.equal(sent.message, 'נשלח (סימולציה)')
  assert.equal(sent.providerMessageId, null)
  assert.equal(store.audits.length, 1)
  assert.deepEqual(store.audits[0], {templateId: 12, adminId: 9, recipient: 'admin@example.invalid', status: 'sent', providerMessageId: null})
  assert.equal('insertEmailSend' in store, false)
})

test('test send uses the configured portal for course and unsigned unsubscribe links', async () => {
  const sent = []
  const provider = {name: 'log', dryRun: true, async send(email) { sent.push(email); return {ok: true, messageId: null} }}
  const options = {config: {enabled: true, extraRecipients: []}, store: memoryStore(), provider,
    input: {templateId: 12, to: admin.email, admin}}
  for (const env of [
    testSendEnv,
    {SERVER_URL: 'https://portal.test.invalid/', NEXT_PUBLIC_SERVER_URL: 'https://other.test.invalid'},
    {NEXT_PUBLIC_SERVER_URL: 'https://portal.test.invalid'},
  ]) {
    assert.equal((await sendTestEmail(options, env)).status, 200)
    const email = sent.at(-1)
    assert.match(email.html, /href="https:\/\/portal\.test\.invalid\/learn\/3"/)
    assert.match(email.text, /https:\/\/portal\.test\.invalid\/learn\/3/)
    assert.match(email.html, /href="https:\/\/portal\.test\.invalid\/emails\/unsubscribe"/)
    assert.equal(email.unsubscribeUrl, 'https://portal.test.invalid/emails/unsubscribe')
    assert.doesNotMatch(email.html + email.text, /example\.invalid/)
  }
})

test('test send adds survey preview query only to opening and closing survey CTAs', async () => {
  const sent = []
  const provider = {name: 'log', dryRun: true, async send(email) { sent.push(email); return {ok: true, messageId: null} }}
  const makeStore = key => ({
    async loadTemplate(id) {
      if (id !== 12) return null
      return {...template, key, ctaUrl: '{{courseUrl}}/survey'}
    },
    async reserveAttempt() { return 1 },
    async finalizeAttempt() {},
  })
  const config = {enabled: true, extraRecipients: []}
  const input = {templateId: 12, to: admin.email, admin}

  for (const [key, preview] of [['opening-survey', 'before'], ['closing-survey', 'after']]) {
    const result = await sendTestEmail({config, store: makeStore(key), provider, input})
    assert.equal(result.status, 200)
    const email = sent.at(-1)
    const href = `https://portal.test.invalid/learn/3/survey?preview=${preview}`
    assert.match(email.subject, /^\[ניסיון\] /)
    assert.match(email.html, new RegExp(href.replace(/[?]/g, '\\?')))
    assert.match(email.text, new RegExp(href.replace(/[?]/g, '\\?')))
  }

  const welcome = await sendTestEmail({config, store: memoryStore(), provider, input})
  assert.equal(welcome.status, 200)
  const welcomeEmail = sent.at(-1)
  assert.match(welcomeEmail.html, /href="https:\/\/portal\.test\.invalid\/learn\/3"/)
  assert.doesNotMatch(welcomeEmail.html, /preview=before|preview=after/)
  assert.doesNotMatch(welcomeEmail.text, /preview=before|preview=after/)

  const external = {...template, key: 'opening-survey', ctaUrl: 'https://evil.example/learn/3/survey'}
  const externalStore = {async loadTemplate() { return external }, async reserveAttempt() { return 1 }, async finalizeAttempt() {}}
  await sendTestEmail({config, store: externalStore, provider, input})
  const externalEmail = sent.at(-1)
  assert.match(externalEmail.html, /https:\/\/evil\.example\/learn\/3\/survey"/)
  assert.doesNotMatch(externalEmail.html, /preview=before/)
})

test('test send with a missing or invalid origin returns 503 before reserving or sending', async () => {
  const store = memoryStore()
  const provider = {name: 'log', dryRun: true, async send() { assert.fail('provider must not be called') }}
  const options = {config: {enabled: true, extraRecipients: []}, store, provider,
    input: {templateId: 12, to: admin.email, admin}}
  for (const env of [{}, {SERVER_URL: 'ftp://portal.test.invalid'}, {SERVER_URL: 'https://portal.test.invalid/learn'}]) {
    assert.deepEqual(await sendTestEmail(options, env), {status: 503, message: 'שליחת הניסיון אינה מוגדרת כרגע.'})
  }
  assert.deepEqual(store.audits, [])
})

test('test send rate-limits an admin to 5 in 10 minutes and prefixes the subject', async () => {
  const sent = []
  const provider = {name: 'log', dryRun: true, async send(email) { sent.push(email); return {ok: true, messageId: null} }}
  const store = memoryStore()
  const config = {enabled: true, extraRecipients: []}
  const input = {templateId: 12, to: admin.email, admin}
  for (let n = 0; n < 5; n++) {
    assert.equal((await sendTestEmail({config, store, provider, input})).status, 200)
  }
  const sixth = await sendTestEmail({config, store, provider, input})
  assert.equal(sixth.status, 429)
  assert.equal(store.audits.length, 5)
  assert.equal(sent.length, 5)
  assert.equal(sent[0].subject, testSendSubjectPrefix + 'שלום נועה')
  assert.match(sent[0].html, /מסע בדיקה/)
  assert.equal(sent[0].to.email, 'admin@example.invalid')
  assert.deepEqual(sent[0].tags, ['email-test', 'course-3', 'welcome'])
  const prefilled = memoryStore({recent: 5})
  const blocked = await sendTestEmail({config, store: prefilled, provider, input})
  assert.equal(blocked.status, 429)
  assert.equal(prefilled.audits.length, 0)
  const failed = {name: 'log', dryRun: true, async send() { return {ok: false, code: 'http_500', outcome: 'unknown'} }}
  const afterFail = memoryStore()
  assert.equal((await sendTestEmail({config, store: afterFail, provider: failed, input})).status, 502)
  assert.equal(afterFail.audits.length, 1, 'ambiguous attempts are counted')
  assert.equal(afterFail.audits[0].status, 'unknown')
  const throwing = {name: 'log', dryRun: true, async send() { throw new Error('synthetic provider failure') }}
  const afterThrow = memoryStore()
  assert.equal((await sendTestEmail({config, store: afterThrow, provider: throwing, input})).status, 502)
  assert.equal(afterThrow.audits.length, 1, 'thrown provider errors are counted too')
  assert.equal(afterThrow.audits[0].status, 'unknown')
  for (let n = 1; n < testSendRateLimit.max; n++) {
    assert.equal((await sendTestEmail({config, store: afterFail, provider: failed, input})).status, 502)
  }
  assert.equal(afterFail.audits.length, testSendRateLimit.max)
  assert.equal((await sendTestEmail({config, store: afterFail, provider, input})).status, 429, 'five failures block the next send')
  assert.equal(afterFail.audits.length, testSendRateLimit.max, 'a 429 does not add a sixth row')
})

test('test send records unknown for ambiguous outcomes and failed only for clear rejections', async () => {
  const config = {enabled: true, extraRecipients: []}
  const input = {templateId: 12, to: admin.email, admin}
  assert.equal(testSendFailedMessage, 'השליחה נכשלה. אפשר לנסות שוב.')
  assert.equal(testSendUnknownMessage, 'לא ברור אם המייל נשלח (תקלת תקשורת). בדקו את תיבת הדואר לפני שמנסים שוב.')
  const outcomes = [
    ['timeout', {ok: false, code: 'timeout', outcome: 'unknown'}, 'unknown', testSendUnknownMessage],
    ['http_500', {ok: false, code: 'http_500', outcome: 'unknown'}, 'unknown', testSendUnknownMessage],
    ['http_429', {ok: false, code: 'http_429', outcome: 'retry'}, 'unknown', testSendUnknownMessage],
    ['connect_failed', {ok: false, code: 'connect_failed', outcome: 'retry'}, 'unknown', testSendUnknownMessage],
    ['http_400', {ok: false, code: 'http_400', outcome: 'rejected'}, 'failed', testSendFailedMessage],
  ]
  for (const [code, result, expected, message] of outcomes) {
    const store = memoryStore()
    const provider = {name: 'fake', dryRun: false, async send() { return result }}
    const response = await sendTestEmail({config, store, provider, input})
    assert.equal(response.status, 502)
    assert.equal(response.message, message, code)
    if (expected === 'unknown') assert.notEqual(response.message, testSendFailedMessage, code)
    assert.equal(store.audits.length, 1, `${code} still counts toward the rate limit`)
    assert.equal(store.audits[0].status, expected, code)
  }
  const store = memoryStore()
  const throwing = {name: 'fake', dryRun: false, async send() { throw new Error('synthetic provider failure') }}
  const thrown = await sendTestEmail({config, store, provider: throwing, input})
  assert.equal(thrown.status, 502)
  assert.equal(thrown.message, testSendUnknownMessage)
  assert.notEqual(thrown.message, testSendFailedMessage)
  assert.equal(store.audits[0].status, 'unknown', 'a thrown send may have reached the provider')
})

test('stale pending test sends display as unresolved at read time only', () => {
  const now = at('2026-11-30T12:00:00.000Z')
  const fresh = new Date(now.getTime() - testSendUnresolvedAfterMs + 1000).toISOString()
  const stale = new Date(now.getTime() - testSendUnresolvedAfterMs).toISOString()
  assert.equal(testSendDisplayStatus('pending', fresh, now), 'pending')
  assert.equal(testSendDisplayStatus('pending', stale, now), 'unresolved')
  assert.equal(testSendDisplayStatus('pending', new Date(fresh), now), 'pending')
  assert.equal(testSendDisplayStatus('pending', new Date(stale), now), 'unresolved')
  for (const status of ['sent', 'failed', 'unknown']) {
    assert.equal(testSendDisplayStatus(status, stale, now), status)
  }
  assert.equal(testSendDisplayStatus('pending', 'not-a-date', now), 'pending')
})

test('test-send collection keeps stored status filterable and shows unresolved in a virtual column', async () => {
  const fields = EmailTestSends.fields
  const status = fields.find(field => field.name === 'status')
  const displayStatus = fields.find(field => field.name === 'displayStatus')
  assert.ok(status, 'the stored status field exists')
  assert.ok(displayStatus, 'the display field exists')
  assert.deepEqual(status.options.map(option => option.value), ['pending', 'sent', 'failed', 'unknown'])
  assert.equal(status.options.some(option => option.value === 'unresolved'), false)
  assert.notEqual(status.virtual, true, 'the stored status is not virtual')
  assert.notEqual(status.admin.disableListFilter, true, 'the stored status stays filterable')
  assert.doesNotMatch(status.admin.description, /«לא הוכרע»/)
  assert.equal(displayStatus.virtual, true)
  assert.equal(displayStatus.admin.readOnly, true)
  assert.equal(displayStatus.admin.disableListFilter, true)
  assert.deepEqual(displayStatus.options.map(option => option.value), ['pending', 'sent', 'failed', 'unknown', 'unresolved'])
  assert.deepEqual(displayStatus.options.map(option => option.label), ['Pending', 'Sent', 'Failed', 'Unknown', 'Unresolved'])
  assert.ok(EmailTestSends.admin.defaultColumns.includes('displayStatus'))
  assert.equal(EmailTestSends.admin.defaultColumns.includes('status'), false)
  assert.equal(EmailTestSends.hooks?.afterRead, undefined, 'no read hook overwrites the stored status')
  assert.deepEqual(EmailTestSends.forceSelect, {status: true, createdAt: true})

  const hook = displayStatus.hooks.afterRead[0]
  const now = Date.now()
  const fresh = new Date(now - testSendUnresolvedAfterMs + 60_000).toISOString()
  const stale = new Date(now - testSendUnresolvedAfterMs - 60_000).toISOString()
  async function read(doc) {
    const value = await hook({value: doc.displayStatus, siblingData: doc, data: doc})
    // The collection afterRead hook was removed: status must survive unchanged.
    return {...doc, status: doc.status, displayStatus: value}
  }
  const stalePending = await read({id: 1, status: 'pending', createdAt: stale})
  assert.equal(stalePending.displayStatus, 'unresolved')
  assert.equal(stalePending.status, 'pending')
  const freshPending = await read({id: 2, status: 'pending', createdAt: fresh})
  assert.equal(freshPending.displayStatus, 'pending')
  assert.equal(freshPending.status, 'pending')
  for (const status of ['sent', 'failed', 'unknown']) {
    const row = await read({id: 3, status, createdAt: stale})
    assert.equal(row.displayStatus, status)
    assert.equal(row.status, status)
  }
  // createdAt lives on the document; the hook must still work if siblingData omits it.
  assert.equal(await hook({siblingData: {status: 'pending'}, data: {status: 'pending', createdAt: stale}}), 'unresolved')
})
