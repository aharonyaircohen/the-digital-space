import assert from 'node:assert/strict'
import pg from 'pg'
import { getPayload } from 'payload'
import config from '../payload.config'
import { copyCourseEmailsConfirm, copyCourseEmailsPreview } from '../emails/endpoints'

// Synthetic courses and templates only. No learners, no addresses and no sends.
const payload = await getPayload({config})
const db = payload.db.pool
// Failure-injection DDL is fixture maintenance; endpoint DML remains restricted.
const ownerURL = process.env.PROOF_OWNER_DATABASE_URL && new URL(process.env.PROOF_OWNER_DATABASE_URL)
const runtimeURL = new URL(process.env.DATABASE_URL!)
if (ownerURL && (ownerURL.hostname !== '127.0.0.1' || ownerURL.pathname !== '/google_learner_proof' ||
    ownerURL.hostname !== runtimeURL.hostname || ownerURL.port !== runtimeURL.port || ownerURL.pathname !== runtimeURL.pathname)) {
  throw new Error('Failure injection requires the owned loopback proof database')
}
const ddl = ownerURL ? new pg.Pool({connectionString:ownerURL.href}) : db
const origin = 'https://test.example.invalid'
const admin = {id: 1, role: 'admin', disabled: false}

type Body = Record<string, unknown>
type Plan = {created: Array<Record<string, unknown>>; skipped: Array<Record<string, unknown>>;
  shiftDays: number; planHash: string; note?: string}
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
// A real confirm carries the preview's keys alongside its digest.
const planKeys = (plan: Plan) => ({
  createdKeys: plan.created.map(item => String(item.key)),
  skippedKeys: plan.skipped.map(item => String(item.key)),
})
const confirmPlan = (body: Body, plan: Plan, user?: Record<string, unknown>, headers?: Record<string, string>) =>
  confirm({...body, planHash: plan.planHash, ...planKeys(plan)}, user, headers)
const previewJson = async (body: Body) => {
  const response = await preview(body)
  assert.equal(response.status, 200)
  const plan = await response.json() as Plan
  assert.match(plan.planHash, /^[a-f0-9]{64}$/)
  return plan
}
const errorChain = (error: unknown) => {
  const parts: string[] = []
  let current: unknown = error
  for (let depth = 0; depth < 6 && current; depth++) {
    if (current instanceof Error) {
      parts.push(current.message)
      current = current.cause
      continue
    }
    if (typeof current === 'object') {
      const value = current as {message?: unknown; cause?: unknown; code?: unknown}
      parts.push(`${value.message ?? ''} ${value.code ?? ''}`)
      current = value.cause
      continue
    }
    parts.push(String(current))
    break
  }
  return parts.join('\n')
}
const rejectsStatus = async (promise: Promise<unknown>, status: number, pattern: RegExp) =>
  assert.rejects(promise, (error: unknown) => {
    const api = error as {status?: number; message?: string}
    return api.status === status && pattern.test(api.message ?? '')
  })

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
  const previewResult = await dry.json() as Plan
  assert.equal(previewResult.shiftDays, 2)
  assert.deepEqual(previewResult.skipped, [])
  assert.equal(previewResult.created.length, 4)
  assert.deepEqual(previewResult.created.map(item => item.key), ['plain', 'scheduled', 'welcome', 'window-only'])
  const welcomePreview = previewResult.created.find(item => item.key === 'welcome')!
  assert.equal(welcomePreview.oldSendAt, '2026-03-26T19:00:00.000Z')
  assert.equal(welcomePreview.newSendAt, '2026-03-28T18:00:00.000Z')
  assert.equal(welcomePreview.newSendUntil, '2026-03-29T19:00:00.000Z')
  assert.equal(welcomePreview.bodyMarked, true)
  assert.equal(welcomePreview.error, null)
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
  const copyResponse = await confirmPlan(body, previewResult)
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
    data: {status: 'approved'} as never, overrideAccess: true}), /Cannot approve this email/, 'a copied dated body stays unapprovable')

  // A sequential replay of the original confirmation is idempotent: its hash no
  // longer matches the recomputed plan, but the whole requested copy is present.
  const replayBefore = fingerprint(await emailsFor(target.id))
  const replay = await confirmPlan(body, previewResult)
  assert.equal(replay.status, 200)
  const replayPlan = await replay.json() as Plan
  assert.equal(replayPlan.note, 'Already copied')
  assert.deepEqual(replayPlan.created, [])
  assert.deepEqual(replayPlan.skipped.map(item => item.key).sort(), ['plain', 'scheduled', 'welcome', 'window-only'])
  assert.equal(replayPlan.shiftDays, 2)
  assert.equal(replayPlan.planHash, previewResult.planHash)
  const afterReplay = await emailsFor(target.id)
  assert.equal(afterReplay.length, 4)
  assert.equal(fingerprint(afterReplay), replayBefore, 'the replay inserted nothing and changed no row')
  assert.equal(fingerprint(await emailsFor(source.id)), sourceBefore)
  assert.equal(await sendsFor(source.id, target.id), 0)

  // A replay must carry the hash of the plan that was actually confirmed: a
  // well-formed but unrelated digest cannot claim an already-copied set.
  await rejectsStatus(confirm({...body, planHash: 'a'.repeat(64), ...planKeys(previewResult)}), 409, /The data changed. Run the preview again/)
  assert.equal(fingerprint(await emailsFor(target.id)), replayBefore, 'a rejected replay changed no row')
  assert.equal(fingerprint(await emailsFor(source.id)), sourceBefore)
  assert.equal(await sendsFor(source.id, target.id), 0)

  // A fresh preview after a successful copy skips every key that is already there;
  // the stale preview hash no longer describes the new plan.
  const retryPreview = await previewJson(body)
  assert.equal(retryPreview.created.length, 0)
  const again = await (await confirmPlan(body, retryPreview)).json() as Plan
  assert.equal(again.created.length, 0)
  assert.deepEqual(again.skipped.map(item => item.key).sort(), ['plain', 'scheduled', 'welcome', 'window-only'])
  assert.equal((await emailsFor(target.id)).length, 4)

  // An overlapping key is reported and left untouched; the other templates are created.
  await make(overlap.id, {key: 'scheduled', title: 'Existing scheduled', trigger: 'scheduled', status: 'draft',
    sendAt: '2027-01-01T10:00:00.000Z', subject: 'Original target copy', body: 'Original target body'})
  const overlapBody = {...body, targetCourseId: String(overlap.id), shiftDays: 0}
  const overlapPreview = await previewJson(overlapBody)
  assert.deepEqual(overlapPreview.skipped, [{key: 'scheduled', title: 'Scheduled'}])
  assert.equal(overlapPreview.created.length, 3)
  assert.equal((await emailsFor(overlap.id)).length, 1, 'preview wrote nothing')
  const overlapConfirm = await (await confirmPlan(overlapBody, overlapPreview)).json() as Plan
  assert.equal(overlapConfirm.created.length, 3)
  assert.equal(overlapConfirm.skipped.length, 1)
  const overlapDocs = await emailsFor(overlap.id)
  assert.equal(overlapDocs.length, 4)
  assert.deepEqual([one(overlapDocs, 'scheduled').title, iso(one(overlapDocs, 'scheduled').sendAt)],
    ['Existing scheduled', '2027-01-01T10:00:00.000Z'])
  assert.equal(one(overlapDocs, 'welcome').body, 'מיום שני [[לבדוק 7.12]] עד [[לבדוק 13.12]]')

  // Replaying the overlapping copy sends the original skip/create lists, so the
  // differing 'scheduled' row is not required to match a copied draft.
  const overlapBefore = fingerprint(overlapDocs)
  const overlapReplay = await confirmPlan(overlapBody, overlapPreview)
  assert.equal(overlapReplay.status, 200)
  const overlapReplayPlan = await overlapReplay.json() as Plan
  assert.equal(overlapReplayPlan.note, 'Already copied')
  assert.deepEqual(overlapReplayPlan.created, [])
  assert.deepEqual(overlapReplayPlan.skipped.map(item => item.key).sort(), ['plain', 'scheduled', 'welcome', 'window-only'])
  assert.equal(overlapReplayPlan.planHash, overlapPreview.planHash)
  const afterOverlapReplay = await emailsFor(overlap.id)
  assert.equal(afterOverlapReplay.length, 4)
  assert.equal(fingerprint(afterOverlapReplay), overlapBefore, 'the replay inserted nothing and changed no row')
  assert.deepEqual([one(afterOverlapReplay, 'scheduled').title, iso(one(afterOverlapReplay, 'scheduled').sendAt)],
    ['Existing scheduled', '2027-01-01T10:00:00.000Z'])
  assert.equal(await sendsFor(source.id, overlap.id), 0)

  // Two drafts, one already on the target with the exact content a copy would
  // write: preview skips it, confirm creates only the other, and a replay of
  // the original lists still counts as already copied.
  const matchSource = await course('S7 synthetic matching-skip source')
  const matchTarget = await course('S7 synthetic matching-skip target')
  const sameDraft = {title: 'Same', trigger: 'enrollment', status: 'draft',
    subject: 'Same subject', body: 'גוף בלי תאריך', sendAt: '2026-04-01T10:00:00.000Z',
    sendUntil: '2026-04-01T22:00:00.000Z'}
  await make(matchSource.id, {key: 'fresh', title: 'Fresh', trigger: 'enrollment', status: 'draft',
    subject: 'Fresh subject', body: 'גוף בלי תאריך'})
  await make(matchSource.id, {key: 'same', ...sameDraft})
  await make(matchTarget.id, {key: 'same', ...sameDraft})
  const matchBody = {sourceCourseId: String(matchSource.id), targetCourseId: String(matchTarget.id), shiftDays: 0}
  const matchPreview = await previewJson(matchBody)
  assert.deepEqual(matchPreview.skipped, [{key: 'same', title: 'Same'}])
  assert.deepEqual(matchPreview.created.map(item => item.key), ['fresh'])
  assert.equal((await emailsFor(matchTarget.id)).length, 1, 'preview wrote nothing')
  // A tampered key list keeps the original digest and must not write.
  await rejectsStatus(confirm({...matchBody, planHash: matchPreview.planHash,
    createdKeys: planKeys(matchPreview).skippedKeys, skippedKeys: planKeys(matchPreview).createdKeys}),
    409, /The data changed. Run the preview again/)
  assert.equal((await emailsFor(matchTarget.id)).length, 1, 'a tampered list wrote nothing')
  const matchConfirm = await (await confirmPlan(matchBody, matchPreview)).json() as Plan
  assert.equal(matchConfirm.created.length, 1)
  assert.equal(matchConfirm.created[0].key, 'fresh')
  assert.equal(matchConfirm.skipped.length, 1)
  const matchDocs = await emailsFor(matchTarget.id)
  assert.equal(matchDocs.length, 2)
  assert.deepEqual([one(matchDocs, 'same').title, one(matchDocs, 'same').subject, iso(one(matchDocs, 'same').sendAt)],
    ['Same', 'Same subject', '2026-04-01T10:00:00.000Z'])
  const matchBefore = fingerprint(matchDocs)
  const matchReplay = await confirmPlan(matchBody, matchPreview)
  assert.equal(matchReplay.status, 200)
  const matchReplayPlan = await matchReplay.json() as Plan
  assert.equal(matchReplayPlan.note, 'Already copied')
  assert.deepEqual(matchReplayPlan.created, [])
  assert.deepEqual(matchReplayPlan.skipped.map(item => item.key).sort(), ['fresh', 'same'])
  assert.equal(matchReplayPlan.planHash, matchPreview.planHash)
  assert.equal(fingerprint(await emailsFor(matchTarget.id)), matchBefore, 'the replay inserted nothing and changed no row')
  assert.equal(await sendsFor(matchSource.id, matchTarget.id), 0)

  // A chosen first date is turned into a day shift on the server, not copied from the client.
  const firstDateBody = {sourceCourseId: String(source.id), targetCourseId: String(firstDateTarget.id),
    newFirstDate: '2026-03-28'}
  const anchored = await previewJson(firstDateBody)
  assert.equal(anchored.shiftDays, 2)
  assert.equal(anchored.created.find(item => item.key === 'welcome')!.newSendAt, '2026-03-28T18:00:00.000Z')
  await confirmPlan(firstDateBody, anchored)
  assert.equal(iso(one(await emailsFor(firstDateTarget.id), 'welcome').sendAt), '2026-03-28T18:00:00.000Z')
  assert.equal(await sendsFor(firstDateTarget.id), 0)

  // Confirm needs the preview digest; a source edit between preview and confirm is a 409.
  await rejectsStatus(confirm(body), 400, /Invalid request/)
  await rejectsStatus(confirm({...body, planHash: 'not-a-digest'}), 400, /Invalid request/)
  await rejectsStatus(confirm({...body, planHash: previewResult.planHash}), 400, /Invalid request/)
  await rejectsStatus(confirm({...body, planHash: previewResult.planHash, createdKeys: 'plain', skippedKeys: []}), 400, /Invalid request/)
  const staleTarget = await course('S7 synthetic stale target')
  const staleBody = {...body, targetCourseId: String(staleTarget.id)}
  const stalePreview = await previewJson(staleBody)
  const welcomeSource = one(await emailsFor(source.id), 'welcome')
  await db.query('UPDATE course_emails SET updated_at = $1 WHERE id = $2',
    [new Date(Date.now() + 86_400_000).toISOString(), welcomeSource.id])
  await rejectsStatus(confirmPlan(staleBody, stalePreview), 409, /The data changed. Run the preview again/)
  assert.equal((await emailsFor(staleTarget.id)).length, 0, 'a stale plan wrote nothing')
  await db.query('UPDATE course_emails SET updated_at = $1 WHERE id = $2', [iso(welcomeSource.updatedAt), welcomeSource.id])

  // A spring-forward gap has no instant after the shift: preview marks it, confirm writes nothing.
  const gapSource = await course('S7 spring gap source')
  const gapTarget = await course('S7 spring gap target')
  await make(gapSource.id, {key: 'gap', title: 'Gap', trigger: 'scheduled', status: 'draft',
    sendAt: '2026-03-26T00:50:00.000Z', sendUntil: '2026-03-26T01:10:00.000Z'})
  const gapBody = {sourceCourseId: String(gapSource.id), targetCourseId: String(gapTarget.id), shiftDays: 1}
  const gapPlan = await previewJson(gapBody)
  assert.equal(gapPlan.created.length, 1)
  assert.match(String(gapPlan.created[0].error), /This local time does not exist after the daylight-saving transition/)
  assert.equal(gapPlan.created[0].data, null)
  await rejectsStatus(confirmPlan(gapBody, gapPlan), 400, /Cannot confirm: some dates are invalid after shifting/)
  assert.equal((await emailsFor(gapTarget.id)).length, 0)

  // The repeated fall-back hour still exists: the source offset wins and the window stays valid.
  const fallbackSource = await course('S7 fallback source')
  const fallbackTarget = await course('S7 fallback target')
  await make(fallbackSource.id, {key: 'fallback', title: 'Fallback', trigger: 'scheduled', status: 'draft',
    sendAt: '2026-10-23T22:20:00.000Z', sendUntil: '2026-10-23T22:50:00.000Z'})
  const fallbackBody = {sourceCourseId: String(fallbackSource.id), targetCourseId: String(fallbackTarget.id), shiftDays: 1}
  const fallbackPlan = await previewJson(fallbackBody)
  assert.equal(fallbackPlan.created.length, 1)
  assert.equal(fallbackPlan.created[0].error, null)
  assert.equal(fallbackPlan.created[0].newSendAt, '2026-10-24T22:20:00.000Z')
  assert.equal(fallbackPlan.created[0].newSendUntil, '2026-10-24T22:50:00.000Z')
  await confirmPlan(fallbackBody, fallbackPlan)
  const fallbackCopied = one(await emailsFor(fallbackTarget.id), 'fallback')
  assert.equal(iso(fallbackCopied.sendAt), '2026-10-24T22:20:00.000Z')
  assert.equal(iso(fallbackCopied.sendUntil), '2026-10-24T22:50:00.000Z')
  assert.equal(fallbackCopied.status, 'draft')

  // A failure on the second insert rolls back the first; nothing from this confirm remains.
  const rollbackSource = await course('S7 rollback source')
  const rollbackTarget = await course('S7 rollback target')
  await make(rollbackSource.id, {key: 'a-first', title: 'First', trigger: 'enrollment', status: 'draft'})
  await make(rollbackSource.id, {key: 'b-second', title: 'Second', trigger: 'enrollment', status: 'draft'})
  const rollbackBody = {sourceCourseId: String(rollbackSource.id), targetCourseId: String(rollbackTarget.id), shiftDays: 0}
  const rollbackPlan = await previewJson(rollbackBody)
  assert.equal(rollbackPlan.created.length, 2)
  await ddl.query(`CREATE OR REPLACE FUNCTION s7_fail_second_insert() RETURNS trigger AS $$
BEGIN
  IF NEW.course_id = ${Number(rollbackTarget.id)} AND NEW.key = 'b-second' THEN
    RAISE EXCEPTION 'synthetic second insert failure';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql`)
  await ddl.query('DROP TRIGGER IF EXISTS s7_fail_second_insert ON course_emails')
  await ddl.query('CREATE TRIGGER s7_fail_second_insert BEFORE INSERT ON course_emails FOR EACH ROW EXECUTE FUNCTION s7_fail_second_insert()')
  try {
    await assert.rejects(confirmPlan(rollbackBody, rollbackPlan), (error: unknown) =>
      /synthetic second insert failure/.test(errorChain(error)))
    assert.equal((await emailsFor(rollbackTarget.id)).length, 0)
  } finally {
    await ddl.query('DROP TRIGGER IF EXISTS s7_fail_second_insert ON course_emails')
    await ddl.query('DROP FUNCTION IF EXISTS s7_fail_second_insert()')
  }

  // Two simultaneous confirms with one digest: the loser becomes a clean skip,
  // not a unique-constraint error or a partial copy.
  const raceSource = await course('S7 race source')
  const raceTarget = await course('S7 race target')
  await make(raceSource.id, {key: 'race', title: 'Race', trigger: 'enrollment', status: 'draft'})
  const raceBody = {sourceCourseId: String(raceSource.id), targetCourseId: String(raceTarget.id), shiftDays: 0}
  const racePlan = await previewJson(raceBody)
  const raceRequests = [
    confirmPlan(raceBody, racePlan),
    confirmPlan(raceBody, racePlan),
  ]
  const raceResponses = await Promise.all(raceRequests)
  for (const response of raceResponses) assert.equal(response.status, 200)
  const raceResults = await Promise.all(raceResponses.map(response => response.json() as Promise<Plan>))
  assert.deepEqual(raceResults.map(plan => plan.created.length).sort(), [0, 1])
  assert.deepEqual(raceResults.map(plan => plan.skipped.length).sort(), [0, 1])
  assert.equal((await emailsFor(raceTarget.id)).length, 1)
  assert.equal(await sendsFor(raceTarget.id), 0)

  // One planned key appears mid-confirm: the unique collision is a stale plan,
  // not an already-copied set, and the rolled-back drafts are never reported.
  const midSource = await course('S7 mid-copy conflict source')
  const midTarget = await course('S7 mid-copy conflict target')
  await make(midSource.id, {key: 'aaa-blocked', title: 'Blocked', trigger: 'enrollment', status: 'draft'})
  await make(midSource.id, {key: 'zzz-conflict', title: 'Conflict', trigger: 'enrollment', status: 'draft'})
  const midBefore = fingerprint(await emailsFor(midSource.id))
  const midBody = {sourceCourseId: String(midSource.id), targetCourseId: String(midTarget.id), shiftDays: 0}
  const midPlan = await previewJson(midBody)
  assert.deepEqual(midPlan.created.map(item => item.key), ['aaa-blocked', 'zzz-conflict'])
  assert.equal((await emailsFor(midTarget.id)).length, 0)

  const lockId = 10910901
  const blocker = await db.connect()
  let triggerInstalled = false
  try {
    await ddl.query(`CREATE OR REPLACE FUNCTION s7_hold_first_insert() RETURNS trigger AS $$
BEGIN
  IF NEW.course_id = ${Number(midTarget.id)} AND NEW.key = 'aaa-blocked' THEN
    PERFORM pg_advisory_xact_lock(${lockId});
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql`)
    await ddl.query('DROP TRIGGER IF EXISTS s7_hold_first_insert ON course_emails')
    await ddl.query('CREATE TRIGGER s7_hold_first_insert BEFORE INSERT ON course_emails FOR EACH ROW EXECUTE FUNCTION s7_hold_first_insert()')
    triggerInstalled = true
    await blocker.query('SELECT pg_advisory_lock($1)', [lockId])
    const pending = assert.rejects(confirmPlan(midBody, midPlan), (error: unknown) => {
      const api = error as {status?: number; message?: string}
      const chain = errorChain(error)
      return api.status === 409 && /The data changed. Run the preview again/.test(api.message ?? '')
        && !chain.includes('aaa-blocked') && !/created/i.test(chain)
    })
    // The transaction blocks on the advisory lock only after its initial empty
    // target read, so the competing insert here is correctly mid-confirm.
    let blocked = false
    for (let attempt = 0; attempt < 400 && !blocked; attempt++) {
      const waiting = await db.query(
        'SELECT count(*)::int AS n FROM pg_locks WHERE locktype = $1 AND objid = $2::oid AND granted = false',
        ['advisory', lockId],
      )
      blocked = Number(waiting.rows[0].n) > 0
      if (!blocked) await new Promise<void>(resolve => setTimeout(resolve, 25))
    }
    assert.ok(blocked, 'confirm reached its first insert before the competing row appeared')
    await make(midTarget.id, {key: 'zzz-conflict', title: 'Pre-existing conflict', trigger: 'enrollment',
      status: 'draft', subject: 'Different subject', body: 'Different body',
      sendAt: '2027-01-01T10:00:00.000Z', sendUntil: '2027-01-02T10:00:00.000Z'})
    await blocker.query('SELECT pg_advisory_unlock($1)', [lockId])
    await pending
    const afterConflict = await emailsFor(midTarget.id)
    assert.equal(afterConflict.length, 1, 'the rolled-back confirm left no drafts')
    const survivor = one(afterConflict, 'zzz-conflict')
    assert.deepEqual([survivor.title, survivor.subject, survivor.body, survivor.trigger, iso(survivor.sendAt)],
      ['Pre-existing conflict', 'Different subject', 'Different body', 'enrollment', '2027-01-01T10:00:00.000Z'])
    assert.equal(afterConflict.some(doc => doc.key === 'aaa-blocked'), false)
    assert.equal(fingerprint(await emailsFor(midSource.id)), midBefore)
    assert.equal(await sendsFor(midSource.id, midTarget.id), 0)
  } finally {
    if (triggerInstalled) {
      await ddl.query('DROP TRIGGER IF EXISTS s7_hold_first_insert ON course_emails')
      await ddl.query('DROP FUNCTION IF EXISTS s7_hold_first_insert()')
    }
    await blocker.query('SELECT pg_advisory_unlock($1)', [lockId])
    blocker.release()
  }

  // Admin-only, origin-checked, valid courses and exactly one shift mode.
  await assert.rejects(preview(body, {id: 2, role: 'learner', disabled: false}), /You do not have permission to perform this action/)
  await assert.rejects(preview(body, {id: 1, role: 'admin', disabled: true}), /You do not have permission to perform this action/)
  await assert.rejects(preview(body, admin, {origin: 'https://other.example.invalid'}), /You do not have permission to perform this action/)
  await assert.rejects(preview({...body, sourceCourseId: String(source.id), targetCourseId: String(source.id)}), /Invalid source or target course/)
  await assert.rejects(preview({...body, targetCourseId: '99999999'}), /Invalid source or target course/)
  await assert.rejects(preview({...body, shiftDays: 1.5}), /Invalid request/)
  await assert.rejects(preview({...body, newFirstDate: '2026-04-01'}), /Invalid request/)
  assert.equal(fingerprint(await emailsFor(source.id)), sourceBefore)
  console.log('PASS email set copy: transactional drafts only, idempotent replay, partial-conflict rejection, stale-plan rejection, DST-safe shifts, body markers, skipped keys, preview without writes and admin/origin checks.')
} finally {
  if (ddl !== db) await ddl.end()
  await payload.destroy()
}
