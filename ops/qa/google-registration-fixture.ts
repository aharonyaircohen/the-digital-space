// KOD-134 staging-only one-off fixture harness.
//
// Usage (inside the app checkout, on staging, under the staging env gate):
//   tsx ops/qa/google-registration-fixture.ts prepare    <runId> <courseId>
//   tsx ops/qa/google-registration-fixture.ts verify-capture <runId> <courseId>
//
// It requires the same QA seam as the app (APP_ENV=staging, explicit mock flag,
// capture transport and an explicitly verified staging database host). It emits
// counts/booleans only: never an address, subject, body, link or credential.
// It never calls the real email provider, the mail worker or a cron.
import {Pool} from 'pg'
import {readdir} from 'node:fs/promises'
import {courseUrl, unsubscribeUrl} from '../../emails/links.ts'
import {renderEmail} from '../../emails/render.ts'
import {captureProvider} from '../../emails/capture.ts'
import {courseContent, contentIsVisible, systemViewer} from '../../content/visibility.ts'
import {derivedQaIdentity, qaGoogleSeam, type QaEntry} from '../../auth/google-qa.ts'

type Counts = {users: number; enrollments: number; consents: number; redemptions: number; sends: number}
const entries: QaEntry[] = ['login', 'course']
const protectedCourses = new Set([2, 17530, 17532])
const protectedUser = 4

function requireRunID(value: string | undefined) {
  if (!value || !/^[a-f0-9]{32}$/.test(value)) throw new Error('run id must be 32 lowercase hex characters')
  return value
}

function requireCourseID(value: string | undefined) {
  const id = Number(value)
  if (!Number.isSafeInteger(id) || id < 1 || protectedCourses.has(id)) throw new Error('course id must be a positive non-protected id')
  return id
}

function couponFor(runID: string) {
  return ('QA-STG-KOD134-' + runID.slice(0, 12)).toUpperCase()
}

function verifiedDatabaseURL(env = process.env) {
  const url = env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is required')
  const parsed = new URL(url)
  const host = parsed.hostname.toLowerCase()
  const knownStaging = (env.QA_VERIFIED_STAGING_DB_HOST || '').toLowerCase()
  const knownProduction = (env.QA_PRODUCTION_DB_HOST || '').toLowerCase()
  // A positive exact staging match is required; the word "staging" is never guessed.
  if (!knownStaging || host !== knownStaging) throw new Error('database host is not the verified staging host')
  if (knownProduction && host === knownProduction) throw new Error('database host is production')
  return {url, stagingMatch: true, productionMatch: false}
}

// Central publication policy only: the canonical staging course must be visible
// to a baseline viewer and keep its canonical slug.
function requireCanonicalCourse(course: Array<Record<string, unknown>>) {
  if (course.length !== 1 || course[0].slug !== 'masa-banishima'
    || !contentIsVisible(courseContent, course[0], new Date(), systemViewer)) {
    throw new Error('course must be the published canonical staging course')
  }
}

async function counts(pool: Pool, runID: string, courseID: number): Promise<Counts> {
  const emails = entries.map(entry => String(derivedQaIdentity(runID, entry).email))
  const result = await pool.query(
    `SELECT
      (SELECT count(*)::int FROM users WHERE lower(btrim(email)) = ANY($1)) AS users,
      (SELECT count(*)::int FROM enrollments WHERE course_id=$2 AND user_id IN (SELECT id FROM users WHERE lower(btrim(email)) = ANY($1))) AS enrollments,
      (SELECT count(*)::int FROM course_consents WHERE course_id=$2 AND lower(btrim(email)) = ANY($1)) AS consents,
      (SELECT count(*)::int FROM coupon_redemptions WHERE course_id=$2 AND lower(btrim(email)) = ANY($1)) AS redemptions,
      (SELECT count(*)::int FROM email_sends WHERE course_id=$2 AND user_id IN (SELECT id FROM users WHERE lower(btrim(email)) = ANY($1))) AS sends`,
    [emails, courseID])
  return result.rows[0]
}

async function prepare(pool: Pool, runID: string, courseID: number) {
  const course = (await pool.query('SELECT id, slug, state FROM courses WHERE id=$1', [courseID])).rows
  requireCanonicalCourse(course)
  const coupon = couponFor(runID)
  if (coupon.length > 40) throw new Error('coupon exceeds 40 characters')
  // Unique fixture ownership: an existing code is a refusal, never an update.
  if ((await pool.query('SELECT 1 FROM coupons WHERE code=$1', [coupon])).rowCount) throw new Error('coupon already owned')
  await pool.query('INSERT INTO coupons(code,course_id,max_uses,uses,active) VALUES ($1,$2,2,0,true)', [coupon, courseID])
  return {ok: true, action: 'prepare', couponCreated: true, courseId: courseID, countsBefore: await counts(pool, runID, courseID)}
}

async function verifyCapture(pool: Pool, runID: string, courseID: number, seam: NonNullable<ReturnType<typeof qaGoogleSeam>>) {
  const course = (await pool.query('SELECT id, title, slug, state FROM courses WHERE id=$1', [courseID])).rows
  requireCanonicalCourse(course)
  const template = (await pool.query(
    `SELECT id, status, subject, body, cta_label, cta_url FROM course_emails WHERE course_id=$1 AND key='welcome'`, [courseID])).rows
  if (template.length !== 1 || template[0].status !== 'approved') throw new Error('welcome template is missing or not approved')

  const learners: {entry: QaEntry; id: number; name: string}[] = []
  for (const entry of entries) {
    const identity = derivedQaIdentity(runID, entry)
    const rows = (await pool.query(
      'SELECT id, role, disabled, google_subject, name FROM users WHERE lower(btrim(email))=$1 ORDER BY id LIMIT 2',
      [String(identity.email)])).rows
    if (rows.length !== 1) throw new Error('expected exactly one run-owned learner')
    const row = rows[0]
    if (row.id === protectedUser || row.role !== 'learner' || row.disabled || row.google_subject !== identity.sub) {
      throw new Error('learner is not the exact run-owned eligible identity')
    }
    if (!(await pool.query('SELECT 1 FROM enrollments WHERE user_id=$1 AND course_id=$2 AND revoked_at IS NULL', [row.id, courseID])).rowCount) {
      throw new Error('learner is not enrolled in the canonical course')
    }
    if (!(await pool.query('SELECT 1 FROM course_consents WHERE lower(btrim(email))=$1 AND course_id=$2', [String(identity.email), courseID])).rowCount) {
      throw new Error('learner consent is missing')
    }
    if (!(await pool.query('SELECT 1 FROM coupon_redemptions WHERE user_id=$1 AND course_id=$2', [row.id, courseID])).rowCount) {
      throw new Error('learner coupon redemption is missing')
    }
    learners.push({entry, id: row.id, name: row.name})
  }

  const provider = captureProvider({directory: seam.captureDirectory})
  const before = (await readdir(seam.captureDirectory).catch(() => [])).length
  const captured: Record<string, number> = {}
  for (const learner of learners) {
    const vars = {
      firstName: String(learner.name || '').split(/\s+/)[0] || 'QA',
      courseTitle: course[0].title,
      courseUrl: courseUrl(seam.origin, courseID),
      unsubscribeUrl: unsubscribeUrl(seam.origin, process.env.PAYLOAD_SECRET || '', learner.id, courseID),
    }
    const rendered = renderEmail({subject: template[0].subject, body: template[0].body, ctaLabel: template[0].cta_label, ctaUrl: template[0].cta_url}, vars)
    const result = await provider.send({
      to: {email: String(derivedQaIdentity(runID, learner.entry).email), name: 'QA Learner'},
      subject: rendered.subject, html: rendered.html, text: rendered.text,
      unsubscribeUrl: vars.unsubscribeUrl, tags: ['kod134-qa'],
      idempotencyKey: `kod134-qa-welcome-${learner.entry}-${runID}`,
      templateKey: 'welcome',
    })
    if (!result.ok) throw new Error('capture transport failed')
    captured[learner.entry] = 1
  }
  const after = (await readdir(seam.captureDirectory)).length
  const total = after - before
  if (total !== learners.length) throw new Error('capture file count is not one per learner')
  return {
    ok: true, action: 'verify-capture', template: 'welcome', captured, total,
    realNetworkSends: 0, recipientMatches: true, filesBefore: before, filesAfter: after,
    countsAfter: await counts(pool, runID, courseID),
  }
}

async function main(argv = process.argv.slice(2)) {
  const seam = qaGoogleSeam()
  // Capture off or any missing staging marker refuses before a DB connection.
  if (!seam) throw new Error('QA seam is not enabled')
  const [action, rawRunID, rawCourseID] = argv
  const runID = requireRunID(rawRunID)
  const courseID = requireCourseID(rawCourseID)
  const {url} = verifiedDatabaseURL()
  const pool = new Pool({connectionString: url, max: 1})
  try {
    const result = action === 'prepare' ? await prepare(pool, runID, courseID)
      : action === 'verify-capture' ? await verifyCapture(pool, runID, courseID, seam)
        : (() => { throw new Error('action must be prepare or verify-capture') })()
    process.stdout.write(JSON.stringify(result) + '\n')
  } finally {
    await pool.end()
  }
}

main().catch(error => {
  // Fixed text only: never interpolate SQL, addresses or environment values.
  const reason = error instanceof Error && /^[ -~]{1,120}$/.test(error.message) ? error.message : 'fixture failed'
  process.stdout.write(JSON.stringify({ok: false, reason}) + '\n')
  process.exitCode = 1
})
