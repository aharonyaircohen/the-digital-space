import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

import { getPayload } from 'payload'

import config from '../payload.config'
import { enrollStudent } from '../students/postgres'
import { workEmails } from '../emails/worker'
import type { EmailConfig } from '../emails/config'
import type { EmailProvider, SendResult } from '../emails/provider'
import { lessonContent, systemViewer, visibilitySql } from '../content/visibility'
import { workOutbox } from '../integrations/worker'
import { readIntegrations } from '../integrations/config'
import type { Connection } from '../database/transaction'

const dbUrl = process.env.DATABASE_URL
if (!dbUrl) throw new Error('DATABASE_URL is required')
const host = new URL(dbUrl).hostname
if (host !== '127.0.0.1') throw new Error('Refusing to run against non-loopback DATABASE_URL host')

const payload = await getPayload({ config })
const realPool = payload.db.pool
const stamp = Date.now().toString(36)
const nonce = randomBytes(3).toString('hex')
const settings: EmailConfig = {
  enabled: true,
  provider: 'brevo',
  allowlist: null,
  serverURL: 'https://test.example.invalid', allowedTypes: ['enrollment-confirmation'], enrollmentCutoff: new Date(0),
  linkSecret: 'synthetic-email-link-secret-0123456789',
}
const hourMs = 3_600_000

type QueryCall = { text: string }

function wrapPool(pool: typeof realPool): { pool: typeof realPool; calls: QueryCall[] } {
  const calls: QueryCall[] = []
  const capture = (text: unknown) => {
    const value = typeof text === 'string' ? text : (text as { text?: unknown } | null)?.text
    calls.push({ text: typeof value === 'string' ? value : String(text) })
  }
  const wrapClient = (client: Connection): Connection =>
    new Proxy(client, {
      get(target, prop, receiver) {
        if (prop === 'query') {
          return (...args: unknown[]) => {
            capture(args[0])
            return Reflect.apply(target.query as (...args: unknown[]) => unknown, target, args)
          }
        }
        const value = Reflect.get(target, prop, receiver)
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value
      },
    }) as Connection

  const wrapped = new Proxy(pool, {
    get(target, prop, receiver) {
      if (prop === 'query') {
        return (...args: unknown[]) => {
          capture(args[0])
          return Reflect.apply(target.query as (...args: unknown[]) => unknown, target, args)
        }
      }
      if (prop === 'connect') {
        return async () => {
          const client: Connection = await target.connect()
          return wrapClient(client)
        }
      }
      const value = Reflect.get(target, prop, receiver)
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value
    },
  }) as typeof pool

  return { pool: wrapped, calls }
}

try {
  const draftCourse = await payload.create({
    collection: 'courses',
    overrideAccess: true,
    data: { title: `KODVIS draft ${stamp}-${nonce}`, format: 'video', state: 'draft' },
  })
  const publishedCourse = await payload.create({
    collection: 'courses',
    overrideAccess: true,
    data: { title: `KODVIS published ${stamp}-${nonce}`, format: 'video', state: 'draft' },
  })

  const createLessonsFor = async (courseId: number) => {
    const draftLesson = await payload.create({
      collection: 'lessons',
      overrideAccess: true,
      data: { course: courseId, title: `draft-lesson-${stamp}`, position: 1, state: 'draft', youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
    })
    const pubNoDate = await payload.create({
      collection: 'lessons',
      overrideAccess: true,
      data: { course: courseId, title: `pub-nodate-${stamp}`, position: 2, state: 'published', youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
    })
    const pubPast = await payload.create({
      collection: 'lessons',
      overrideAccess: true,
      data: { course: courseId, title: `pub-past-${stamp}`, position: 3, state: 'published', publishAt: new Date(Date.now() - hourMs).toISOString(), youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
    })
    const pubFuture = await payload.create({
      collection: 'lessons',
      overrideAccess: true,
      data: { course: courseId, title: `pub-future-${stamp}`, position: 4, state: 'published', publishAt: new Date(Date.now() + hourMs).toISOString(), youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
    })
    return { draftLesson, pubNoDate, pubPast, pubFuture }
  }

  const draftCourseLessons = await createLessonsFor(draftCourse.id)
  const publishedCourseLessons = await createLessonsFor(publishedCourse.id)

  await payload.update({
    collection: 'courses',
    id: publishedCourse.id,
    overrideAccess: true,
    data: { state: 'published' },
  })

  const makeUser = async (name: string, courseIds: number[]) => {
    const res = await enrollStudent(realPool, {
      email: `${name}-${stamp}-${nonce}@example.invalid`,
      name: `${name} Fixture`,
      source: 'manual',
      courseIds,
    })
    assert.ok(typeof res.studentId === 'number')
    return res.studentId
  }

  const activeUserId = await makeUser('vis-sys-active', [draftCourse.id, publishedCourse.id])
  await realPool.query('UPDATE users SET can_preview_drafts=true WHERE id=$1', [activeUserId])
  const revokedUserId = await makeUser('vis-sys-revoked', [draftCourse.id, publishedCourse.id])
  await makeUser('vis-sys-noenroll', [])

  await realPool.query(
    'UPDATE enrollments SET revoked_at=now(), revoked_reason=$2, updated_at=now() WHERE user_id=$1 AND revoked_at IS NULL',
    [revokedUserId, 'sys-char-revoke'],
  )

  const makeLessonTemplate = async (courseId: number, key: string, lessonId: number) =>
    payload.create({
      collection: 'course-emails',
      overrideAccess: true,
      data: {
        course: courseId,
        key,
        title: `Sys ${key}`,
        trigger: 'enrollment',
        status: 'approved',
        subject: 'נושא מערכת',
        body: 'שלום {{firstName}}',
        ctaLabel: 'כניסה',
        ctaUrl: '{{courseUrl}}',
        requiresLesson: lessonId,
      },
    })

  // Four requiring-lesson templates per course (8 total), each tied to its own course's lesson.
  await makeLessonTemplate(publishedCourse.id, `sys-pub-draft-${nonce}`, publishedCourseLessons.draftLesson.id)
  await makeLessonTemplate(publishedCourse.id, `sys-pub-nodate-${nonce}`, publishedCourseLessons.pubNoDate.id)
  await makeLessonTemplate(publishedCourse.id, `sys-pub-past-${nonce}`, publishedCourseLessons.pubPast.id)
  await makeLessonTemplate(publishedCourse.id, `sys-pub-future-${nonce}`, publishedCourseLessons.pubFuture.id)
  await makeLessonTemplate(draftCourse.id, `sys-draft-draft-${nonce}`, draftCourseLessons.draftLesson.id)
  await makeLessonTemplate(draftCourse.id, `sys-draft-nodate-${nonce}`, draftCourseLessons.pubNoDate.id)
  await makeLessonTemplate(draftCourse.id, `sys-draft-past-${nonce}`, draftCourseLessons.pubPast.id)
  await makeLessonTemplate(draftCourse.id, `sys-draft-future-${nonce}`, draftCourseLessons.pubFuture.id)

  const sent: Array<{ to: string; templateKey: string | undefined }> = []
  const fakeProvider: EmailProvider = {
    name: 'fake',
    dryRun: false,
    async send(email): Promise<SendResult> {
      sent.push({ to: email.to.email, templateKey: email.tags?.[1] })
      return { ok: true, messageId: 'synthetic-sys' }
    },
  }

  const activeEmail = `vis-sys-active-${stamp}-${nonce}@example.invalid`
  const allowlist = [
    activeEmail,
    `vis-sys-revoked-${stamp}-${nonce}@example.invalid`,
    `vis-sys-noenroll-${stamp}-${nonce}@example.invalid`,
  ].map((email) => email.toLowerCase())

  const wrapped = wrapPool(realPool)
  await workEmails(wrapped.pool, { ...settings, allowlist }, fakeProvider, new Date(), () => new Date())

  // Only the two released lessons in the published course send to the active enrolled learner.
  assert.equal(sent.length, 2)
  assert.deepEqual(sent.map((entry) => entry.to), [activeEmail, activeEmail])
  assert.deepEqual(
    sent.map((entry) => entry.templateKey).sort(),
    [`sys-pub-nodate-${nonce}`, `sys-pub-past-${nonce}`].sort(),
  )

  // The executed claim SQL must compare the lesson release time to clock_timestamp() (actual l alias).
  const claimQueries = wrapped.calls.filter(
    (call) => call.text.includes('email_sends') && call.text.includes('course_emails') && call.text.includes('requires_lesson_id'),
  )
  const hasClockLessonCompare = claimQueries.some((call) =>
    /\bl\.publish_at\s+IS\s+NULL\s+OR\s+l\.publish_at\s*<=\s*clock_timestamp\(\)/i.test(call.text),
  )
  assert.equal(hasClockLessonCompare, true)

  // Progress baseline: for each course only published+past/no-date lessons count; completed is null-date only.
  const completeLesson = async (lessonId: number) => {
    await payload.create({
      collection: 'lesson-progress',
      overrideAccess: true,
      data: { user: activeUserId, lesson: lessonId, status: 'completed', completedAt: new Date().toISOString() },
    })
  }
  for (const lessons of [draftCourseLessons, publishedCourseLessons]) {
    await completeLesson(lessons.pubNoDate.id)
    await completeLesson(lessons.draftLesson.id)
    await completeLesson(lessons.pubFuture.id)
  }

  const enqueueEvent = async (courseId: number, key: string) => {
    await realPool.query(
      `INSERT INTO domain_events(type,user_id,course_id,payload,idempotency_key,attempts,next_attempt_at)
       VALUES('course_completed',$1,$2,'{}'::jsonb,$3,0,now())`,
      [activeUserId, courseId, key],
    )
  }
  await enqueueEvent(publishedCourse.id, `sys-outbox-pub-${nonce}`)
  await enqueueEvent(draftCourse.id, `sys-outbox-draft-${nonce}`)

  type BrevoCall = { email: string; courses: string; courseProgress: number; listIds: number[] }
  const brevoCalls: BrevoCall[] = []
  const fakeFetch: typeof fetch = async (_url, req) => {
    const body: unknown = JSON.parse(String(req?.body))
    if (!body || typeof body !== 'object') throw new Error('unexpected brevo body')
    const record = body as Record<string, unknown>
    const attributes = record.attributes
    if (!attributes || typeof attributes !== 'object') throw new Error('unexpected brevo attributes')
    const attrs = attributes as Record<string, unknown>
    const email = record.email
    const courses = attrs.COURSES
    const courseProgress = attrs.COURSE_PROGRESS
    const listIds = record.listIds
    if (typeof email !== 'string' || typeof courses !== 'string' || typeof courseProgress !== 'number') {
      throw new Error('unexpected brevo contact shape')
    }
    if (!Array.isArray(listIds) || !listIds.every((value) => typeof value === 'number')) {
      throw new Error('unexpected brevo listIds')
    }
    brevoCalls.push({ email, courses, courseProgress, listIds })
    return new Response(null, { status: 204 })
  }

  const brevoConfig = readIntegrations({
    BREVO_SYNC_ENABLED: 'true',
    BREVO_API_KEY: 'fixture',
    BREVO_EVENT_LISTS: '{"course_completed":{"operational":[10],"marketing":[20]}}',
  }).brevo
  assert.ok(brevoConfig)

  const handled = await workOutbox(realPool, brevoConfig, fakeFetch)

  // Draft events are skipped; only the published course contributes a contact.
  assert.equal(handled, 2)
  assert.equal(brevoCalls.length, 1)
  assert.deepEqual(
    brevoCalls
      .map((call) => ({ email: call.email, courses: call.courses, courseProgress: call.courseProgress }))
      .sort((a, b) => a.courses.localeCompare(b.courses) || a.courseProgress - b.courseProgress),
    [
      { email: activeEmail, courses: publishedCourse.title, courseProgress: 50 },
    ],
  )
  const eventStatuses = await realPool.query<{ status: string }>(
    `SELECT status FROM domain_events WHERE idempotency_key = ANY($1::text[]) ORDER BY idempotency_key`,
    [[`sys-outbox-draft-${nonce}`, `sys-outbox-pub-${nonce}`]],
  )
  assert.deepEqual(eventStatuses.rows.map((row) => row.status), ['skipped_ineligible', 'delivered'])

  // Clock probe executes the real central-builder SQL forms on the same row.
  // Semantics (preserved): now() is transaction-stable => false after the row becomes
  // past inside this tx; clock_timestamp() sees wall time => true; CTE clock.t (now()) => false.
  const nowParams: unknown[] = []
  const clockParams: unknown[] = []
  const cteParams: unknown[] = []
  const nowSql = visibilitySql(lessonContent, { alias: 'l', clock: 'now()', parameters: nowParams }, systemViewer)
  const clockSql = visibilitySql(lessonContent, { alias: 'l', clock: 'clock_timestamp()', parameters: clockParams }, systemViewer)
  const cteSql = visibilitySql(lessonContent, { alias: 'l', clock: { cte: 'clock', column: 't' }, parameters: cteParams }, systemViewer)
  assert.deepEqual(nowParams, [])
  assert.deepEqual(clockParams, [])
  assert.deepEqual(cteParams, [])

  const client = await realPool.connect()
  try {
    await client.query('BEGIN')
    await client.query('CREATE TEMP TABLE _kodvis_clock_probe (state text, publish_at timestamptz, archived_at timestamptz) ON COMMIT DROP')
    await client.query("INSERT INTO _kodvis_clock_probe(state, publish_at) VALUES ('published', clock_timestamp() + interval '300 milliseconds')")
    await delay(600)
    const { rows: nowRows } = await client.query(`SELECT (${nowSql}) AS released FROM _kodvis_clock_probe l`)
    const { rows: clockRows } = await client.query(`SELECT (${clockSql}) AS released FROM _kodvis_clock_probe l`)
    const { rows: cteRows } = await client.query(`WITH clock AS (SELECT now() AS t) SELECT (${cteSql}) AS released FROM _kodvis_clock_probe l CROSS JOIN clock`)
    assert.equal(nowRows[0]?.released, false)
    assert.equal(clockRows[0]?.released, true)
    assert.equal(cteRows[0]?.released, false)
  } finally {
    await client.query('ROLLBACK').catch(() => undefined)
    client.release()
  }

  console.log(`PASS content-visibility-system-db (emailSends=${sent.length}, outboxDeliveries=${brevoCalls.length})`)
} finally {
  await payload.destroy()
}
