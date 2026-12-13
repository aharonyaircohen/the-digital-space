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
import {readdir, readFile, mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {courseUrl, unsubscribeUrl} from '../../emails/links.ts'
import {renderEmail} from '../../emails/render.ts'
import {captureProvider} from '../../emails/capture.ts'
import {courseContent, contentIsVisible, systemViewer} from '../../content/visibility.ts'
import {derivedQaIdentity, qaGoogleSeam, type QaEntry} from '../../auth/google-qa.ts'

type Counts = {users: number; enrollments: number; consents: number; redemptions: number; payments: number; sends: number}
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

export function verifiedDatabaseURL(env = process.env) {
  const url = env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is required')
  const parsed = new URL(url)
  const host = parsed.hostname.toLowerCase()
  const knownStaging = (env.QA_VERIFIED_STAGING_DB_HOST || '').toLowerCase()
  const knownProduction = (env.QA_PRODUCTION_DB_HOST || '').toLowerCase()
  // A positive exact staging match is required; the word "staging" is never guessed.
  if (!knownStaging || host !== knownStaging) throw new Error('database host is not the verified staging host')
  if (!knownProduction || knownProduction === knownStaging || host === knownProduction) throw new Error('production database inventory is missing or unsafe')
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
      (SELECT count(*)::int FROM payments WHERE course_id=$2 AND lower(btrim(login_email)) = ANY($1)) AS payments,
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
  const before = await counts(pool, runID, courseID)
  if (Object.values(before).some(n => n !== 0)) throw new Error('run must start with no owned rows')
  await pool.query('INSERT INTO coupons(code,course_id,max_uses,uses,active) VALUES ($1,$2,2,0,true)', [coupon, courseID])
  return {ok: true, action: 'prepare', couponCreated: true, courseId: courseID, databaseVerified: true, countsBefore: before}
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

  const finalCounts = await counts(pool, runID, courseID)
  if (['users', 'enrollments', 'consents', 'redemptions', 'payments'].some(k => finalCounts[k as keyof Counts] !== 2) || finalCounts.sends !== 0) {
    throw new Error('run row bounds failed')
  }
  const coupon = (await pool.query('SELECT id, course_id, max_uses, uses FROM coupons WHERE code=$1', [couponFor(runID)])).rows
  if (coupon.length !== 1 || coupon[0].course_id !== courseID || coupon[0].max_uses !== 2 || coupon[0].uses !== 2) throw new Error('owned coupon bounds failed')
  const redemptions = (await pool.query(
    `SELECT count(*)::int AS n FROM coupon_redemptions r JOIN payments p ON p.id=r.payment_id
     WHERE r.coupon_id=$1 AND r.course_id=$2 AND lower(btrim(r.email)) = ANY($3)
       AND p.provider='coupon' AND p.sum=0 AND p.outcome='enrolled' AND p.user_id=r.user_id`,
    [coupon[0].id, courseID, entries.map(entry => String(derivedQaIdentity(runID, entry).email))])).rows
  if (redemptions[0]?.n !== 2) throw new Error('owned zero-price redemptions failed')

  // Isolate this run's files; read back actual capture payloads, never inferred
  // recipient booleans or directory deltas. Existing valid captures are reused.
  const directory = join(seam.captureDirectory, 'kod134-' + runID)
  await mkdir(directory, {recursive: true, mode: 0o700})
  const provider = captureProvider({directory})
  for (const learner of learners) {
    const vars = {
      firstName: String(learner.name || '').split(/\s+/)[0] || 'QA',
      courseTitle: course[0].title,
      courseUrl: courseUrl(seam.origin, courseID),
      unsubscribeUrl: unsubscribeUrl(seam.origin, process.env.PAYLOAD_SECRET || '', learner.id, courseID),
    }
    const rendered = renderEmail({subject: template[0].subject, body: template[0].body, ctaLabel: template[0].cta_label, ctaUrl: template[0].cta_url}, vars)
    const email = String(derivedQaIdentity(runID, learner.entry).email)
    const key = `kod134-qa-welcome-${learner.entry}-${runID}`
    await ensureWelcomeCapture(directory, {email, key, ...rendered}, async () => {
      const result = await provider.send({
        to: {email, name: 'QA Learner'}, ...rendered,
        unsubscribeUrl: vars.unsubscribeUrl, tags: ['kod134-qa'], idempotencyKey: key, templateKey: 'welcome',
      })
      if (!result.ok) throw new Error('capture transport failed')
    })
  }
  if ((await readdir(directory)).length !== 2) throw new Error('capture file bounds failed')
  return {
    ok: true, action: 'verify-capture', courseId: courseID, databaseVerified: true,
    template: 'welcome', captured: {login: 1, course: 1}, total: 2,
    realNetworkSends: 0, recipientMatches: true, countsAfter: finalCounts,
  }
}

// Exported for offline content/idempotency tests; no DB or service side effects.
export async function ensureWelcomeCapture(directory: string, expected: {email: string; key: string; subject: string; html: string; text: string}, send: () => Promise<void>) {
  const read = async () => {
    const records: Record<string, unknown>[] = []
    for (const file of await readdir(directory)) {
      if (!/^[A-Za-z0-9_-]+\.json$/.test(file)) throw new Error('unexpected capture file')
      const record = JSON.parse(await readFile(join(directory, file), 'utf8'))
      if (record.idempotencyKey === expected.key) records.push(record)
    }
    return records
  }
  let records = await read()
  if (records.length === 0) { await send(); records = await read() }
  const record = records[0]
  if (records.length !== 1 || !record || record.templateKey !== 'welcome'
    || (record.to as {email?: unknown})?.email !== expected.email
    || record.subject !== expected.subject || record.html !== expected.html || record.text !== expected.text) {
    throw new Error('welcome capture content mismatch')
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
  const pool = new Pool({connectionString: url, max: 1, statement_timeout: 10000, connectionTimeoutMillis: 10000})
  try {
    // Serialize only this run; protects capture reuse across concurrent invocations.
    await pool.query('SELECT pg_advisory_lock(hashtext($1))', ['kod134-' + runID])
    const result = action === 'prepare' ? await prepare(pool, runID, courseID)
      : action === 'verify-capture' ? await verifyCapture(pool, runID, courseID, seam)
        : (() => { throw new Error('action must be prepare or verify-capture') })()
    process.stdout.write(JSON.stringify(result) + '\n')
  } finally {
    await pool.end()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(() => {
  // Fixed text only: never interpolate SQL, addresses or environment values.
  process.stdout.write(JSON.stringify({ok: false, reason: 'fixture failed'}) + '\n')
  process.exitCode = 1
})
