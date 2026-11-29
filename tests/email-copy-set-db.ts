import assert from 'node:assert/strict'
import { getPayload } from 'payload'
import config from '../payload.config'
import { copyCourseEmailsConfirm, copyCourseEmailsPreview } from '../emails/endpoints'

// Synthetic courses and templates only. No learners, no addresses and no sends.
const payload = await getPayload({config})
const db = payload.db.pool
const origin = 'https://test.example.invalid'
const admin = {id: 1, role: 'admin', disabled: false}

type Body = Record<string, unknown>
const call = async (handler: typeof copyCourseEmailsPreview, path: string, body: Body,
  user: Record<string, unknown> = admin, headers: Record<string, string> = {origin}) => {
  const request = new Request(`${origin}/admin/api${path}`, {
    method: 'POST', headers: {'content-type': 'application/json', ...headers}, body: JSON.stringify(body),
  })
  return handler(Object.assign(request, {payload, user}) as never)
}
const preview = (body: Body, user?: Record<string, unknown>, headers?: Record<string, string>) =>
  call(copyCourseEmailsPreview, '/copy-course-emails-preview', body, user, headers)
const confirm = (body: Body, user?: Record<string, unknown>, headers?: Record<string, string>) =>
  call(copyCourseEmailsConfirm, '/copy-course-emails', body, user, headers)

const course = async (title: string) => payload.create({collection: 'courses',
  data: {title, format: 'video', state: 'draft'}, overrideAccess: true})
const make = (id: string | number, data: Record<string, unknown>) => payload.create({
  collection: 'course-emails', overrideAccess: true,
  data: {course: id, subject: 'Synthetic subject', body: 'Synthetic body', ...data} as never,
})
const emailsFor = async (id: string | number) => (await payload.find({
  collection: 'course-emails', where: {course: {equals: id}},
  depth: 0, pagination: false, sort: 'key', overrideAccess: true,
})).docs
const one = (docs: Awaited<ReturnType<typeof emailsFor>>, key: string) => docs.find(doc => doc.key === key)!
const fingerprint = (docs: Awaited<ReturnType<typeof emailsFor>>) => JSON.stringify(docs.map(doc => ({
  key: doc.key, title: doc.title, status: doc.status, trigger: doc.trigger,
  subject: doc.subject, body: doc.body, ctaLabel: doc.ctaLabel, ctaUrl: doc.ctaUrl,
  sendAt: doc.sendAt, sendUntil: doc.sendUntil, notBefore: doc.notBefore,
})))
const iso = (value: unknown) => value ? new Date(value as string).toISOString() : null
const sendsFor = async (...ids: (string | number)[]) => Number((await db.query(
  'SELECT count(*)::int AS n FROM email_sends WHERE course_id = ANY($1::int[])', [ids],
)).rows[0].n)

try {
  const source = await course('S7 synthetic source')
  const target = await course('S7 synthetic empty target')
  const overlap = await course('S7 synthetic overlapping target')
  const firstDateTarget = await course('S7 synthetic new-first-date target')

  // An approved email with dates in its body, a scheduled email across the autumn
  // fallback, a paused enrollment window with no sendAt, and a plain draft.
  await make(source.id, {key: 'welcome', title: 'Welcome', trigger: 'enrollment', status: 'approved',
    body: 'מיום שני 7.12 עד 13.12', sendAt: '2026-03-26T19:00:00.000Z', sendUntil: '2026-03-27T19:00:00.000Z',
    notBefore: '2026-03-20T19:00:00.000Z', ctaLabel: 'כניסה', ctaUrl: '{{courseUrl}}'})
  await make(source.id, {key: 'scheduled', title: 'Scheduled', trigger: 'scheduled', status: 'approved',
    sendAt: '2026-10-24T18:00:00.000Z', sendUntil: '2026-10-24T20:00:00.000Z', body: 'גוף בלי תאריך'})
  await make(source.id, {key: 'window-only', title: 'Window only', trigger: 'enrollment', status: 'paused',
    sendUntil: '2026-03-27T19:00:00.000Z', notBefore: '2026-03-20T19:00:00.000Z'})
  await make(source.id, {key: 'plain', title: 'Plain', trigger: 'enrollment', status: 'draft'})
  const sourceBefore = fingerprint(await emailsFor(source.id))
  const body = {sourceCourseId: String(source.id), targetCourseId: String(target.id), shiftDays: 2}

  // Preview is read-only and shows the shifted dates and body markers.
  const dry = await preview(body)
  assert.equal(dry.status, 200)
  const previewResult = await dry.json() as {created: Array<Record<string, unknown>>; skipped: unknown[]; shiftDays: number}
  assert.equal(previewResult.shiftDays, 2)
  assert.deepEqual(previewResult.skipped, [])
  assert.equal(previewResult.created.length, 4)
  assert.deepEqual(previewResult.created.map(item => item.key), ['plain', 'scheduled', 'welcome', 'window-only'])
  const welcomePreview = previewResult.created.find(item => item.key === 'welcome')!
  assert.equal(welcomePreview.oldSendAt, '2026-03-26T19:00:00.000Z')
  assert.equal(welcomePreview.newSendAt, '2026-03-28T18:00:00.000Z')
  assert.equal(welcomePreview.newSendUntil, '2026-03-29T19:00:00.000Z')
  assert.equal(welcomePreview.bodyMarked, true)
  const scheduledPreview = previewResult.created.find(item => item.key === 'scheduled')!
  assert.equal(scheduledPreview.newSendAt, '2026-10-26T19:00:00.000Z', 'autumn fallback keeps 21:00 local')
  const windowPreview = previewResult.created.find(item => item.key === 'window-only')!
  assert.equal(windowPreview.oldSendAt, null)
  assert.equal(windowPreview.newSendAt, null)
  assert.equal(windowPreview.newSendUntil, '2026-03-29T19:00:00.000Z')
  assert.equal((await emailsFor(target.id)).length, 0)
  assert.equal(fingerprint(await emailsFor(source.id)), sourceBefore)
  assert.equal(await sendsFor(source.id, target.id), 0)

  // Confirm writes drafts only: no approvals, no recipients, no source changes.
  const copyResponse = await confirm(body)
  assert.equal(copyResponse.status, 200)
  const copied = await emailsFor(target.id)
  assert.equal(copied.length, 4)
  for (const doc of copied) {
    assert.equal(doc.status, 'draft')
  }
  const copiedWelcome = one(copied, 'welcome')
  assert.equal(copiedWelcome.trigger, 'enrollment')
  assert.equal(copiedWelcome.subject, 'Synthetic subject')
  assert.equal(copiedWelcome.body, 'מיום שני [[לבדוק 7.12]] עד [[לבדוק 13.12]]')
  assert.equal(copiedWelcome.ctaLabel, 'כניסה')
  assert.equal(copiedWelcome.ctaUrl, '{{courseUrl}}')
  assert.equal(iso(copiedWelcome.sendAt), '2026-03-28T18:00:00.000Z')
  assert.equal(iso(copiedWelcome.notBefore), '2026-03-22T19:00:00.000Z')
  assert.equal(iso(one(copied, 'window-only').sendAt), null)
  assert.equal(iso(one(copied, 'window-only').notBefore), '2026-03-22T19:00:00.000Z')
  assert.equal(fingerprint(await emailsFor(source.id)), sourceBefore)
  assert.equal(await sendsFor(source.id, target.id), 0)
  await assert.rejects(payload.update({collection: 'course-emails', id: copiedWelcome.id,
    data: {status: 'approved'} as never, overrideAccess: true}), /אי אפשר לאשר/, 'a copied dated body stays unapprovable')

  // A retry skips what is already there; it never overwrites a target key.
  const again = await (await confirm(body)).json() as {created: unknown[]; skipped: Array<{key: string}>}
  assert.equal(again.created.length, 0)
  assert.deepEqual(again.skipped.map(item => item.key).sort(), ['plain', 'scheduled', 'welcome', 'window-only'])
  assert.equal((await emailsFor(target.id)).length, 4)

  // An overlapping key is reported and left untouched; the other templates are created.
  await make(overlap.id, {key: 'scheduled', title: 'Existing scheduled', trigger: 'scheduled', status: 'draft',
    sendAt: '2027-01-01T10:00:00.000Z', subject: 'Original target copy', body: 'Original target body'})
  const overlapBody = {...body, targetCourseId: String(overlap.id), shiftDays: 0}
  const overlapPreview = await (await preview(overlapBody)).json() as {created: unknown[]; skipped: Array<{key: string; title: string}>}
  assert.deepEqual(overlapPreview.skipped, [{key: 'scheduled', title: 'Scheduled'}])
  assert.equal(overlapPreview.created.length, 3)
  assert.equal((await emailsFor(overlap.id)).length, 1, 'preview wrote nothing')
  const overlapConfirm = await (await confirm(overlapBody)).json() as {created: unknown[]; skipped: unknown[]}
  assert.equal(overlapConfirm.created.length, 3)
  assert.equal(overlapConfirm.skipped.length, 1)
  const overlapDocs = await emailsFor(overlap.id)
  assert.equal(overlapDocs.length, 4)
  assert.deepEqual([one(overlapDocs, 'scheduled').title, iso(one(overlapDocs, 'scheduled').sendAt)],
    ['Existing scheduled', '2027-01-01T10:00:00.000Z'])
  assert.equal(one(overlapDocs, 'welcome').body, 'מיום שני [[לבדוק 7.12]] עד [[לבדוק 13.12]]')

  // A chosen first date is turned into a day shift on the server, not copied from the client.
  const firstDateBody = {sourceCourseId: String(source.id), targetCourseId: String(firstDateTarget.id),
    newFirstDate: '2026-03-28'}
  const anchored = await (await preview(firstDateBody)).json() as {shiftDays: number; created: Array<Record<string, unknown>>}
  assert.equal(anchored.shiftDays, 2)
  assert.equal(anchored.created.find(item => item.key === 'welcome')!.newSendAt, '2026-03-28T18:00:00.000Z')
  await confirm(firstDateBody)
  assert.equal(iso(one(await emailsFor(firstDateTarget.id), 'welcome').sendAt), '2026-03-28T18:00:00.000Z')
  assert.equal(await sendsFor(firstDateTarget.id), 0)

  // Admin-only, origin-checked, valid courses and exactly one shift mode.
  await assert.rejects(preview(body, {id: 2, role: 'learner', disabled: false}), /אין הרשאה/)
  await assert.rejects(preview(body, {id: 1, role: 'admin', disabled: true}), /אין הרשאה/)
  await assert.rejects(preview(body, admin, {origin: 'https://other.example.invalid'}), /אין הרשאה/)
  await assert.rejects(preview({...body, sourceCourseId: String(source.id), targetCourseId: String(source.id)}), /קורס/)
  await assert.rejects(preview({...body, targetCourseId: '99999999'}), /קורס/)
  await assert.rejects(preview({...body, shiftDays: 1.5}), /הבקשה אינה תקינה/)
  await assert.rejects(preview({...body, newFirstDate: '2026-04-01'}), /הבקשה אינה תקינה/)
  assert.equal(fingerprint(await emailsFor(source.id)), sourceBefore)
  console.log('PASS email set copy: drafts only, DST-safe shifts, body markers, skipped keys, new first date, preview without writes and admin/origin checks.')
} finally {
  await payload.destroy()
}
