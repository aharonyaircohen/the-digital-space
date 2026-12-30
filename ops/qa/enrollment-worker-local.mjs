// Run only inside a disposable PostgreSQL container's --network none namespace.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {randomUUID, createHash} from 'node:crypto'
import {mkdir, readFile, readdir, writeFile, access} from 'node:fs/promises'
import {dirname, isAbsolute, join} from 'node:path'
import {connect} from 'node:net'
import pg from 'pg'
import {readEmailConfig} from '../../emails/config.ts'
import {emailProvider} from '../../emails/provider.ts'
import {workEmails} from '../../emails/worker.ts'
import {renderEnrollmentConfirmation} from '../../emails/enrollment-confirmation.ts'
import {courseContent, systemViewer, visibilitySql} from '../../content/visibility.ts'

// A closed environment rejects inherited sending, telemetry and cloud credentials.
const allowedEnvironment = new Set(['PATH', 'APP_ENV', 'NODE_ENV', 'DATABASE_URL',
  'EMAIL_TRANSPORT', 'EMAIL_PROVIDER', 'EMAIL_SENDING_ENABLED', 'EMAIL_ALLOWED_TYPES',
  'EMAIL_ENROLLMENT_CUTOFF', 'EMAIL_LINK_SECRET', 'EMAIL_CAPTURE_DIR', 'SERVER_URL'])
for (const key of Object.keys(process.env)) assert(allowedEnvironment.has(key), 'Use the documented env -i invocation')
assert.equal(process.env.APP_ENV, 'local')
assert.equal(process.env.DATABASE_URL, 'postgres://postgres@127.0.0.1:5432/t101_worker_restored')
assert.equal(process.env.EMAIL_TRANSPORT, 'capture')
assert.equal(process.env.EMAIL_PROVIDER, 'log')
assert.equal(process.env.EMAIL_SENDING_ENABLED, 'true')
assert.equal(process.env.EMAIL_ALLOWED_TYPES, 'enrollment-confirmation')
assert.equal(process.env.SERVER_URL, 'https://course-hub-private-preview.onrender.com')
const links = JSON.parse(execFileSync('ip', ['-j', 'link'], {timeout: 2000, encoding: 'utf8'}))
assert.deepEqual(links.map(link => link.ifname), ['lo'], 'Only loopback may exist')
for (const family of ['-4', '-6']) {
  const routes = JSON.parse(execFileSync('ip', [family, '-j', 'route'], {timeout: 2000, encoding: 'utf8'}))
  assert.deepEqual(routes, [], 'No outbound routes may exist')
}
const outboundError = await new Promise((resolve, reject) => {
  const socket = connect({host: '1.1.1.1', port: 443})
  socket.setTimeout(1000, () => {socket.destroy(); reject(new Error('Outbound probe timed out instead of being blocked'))})
  socket.once('connect', () => {socket.destroy(); reject(new Error('Outbound network is available'))})
  socket.once('error', error => {socket.destroy(); resolve(error.code)})
})
assert.equal(outboundError, 'ENETUNREACH')
globalThis.fetch = async () => {throw new Error('NETWORK_FORBIDDEN')}
const config = readEmailConfig()
assert.equal(config.allowlist, null, 'Do not hide historical enrollments behind a recipient allowlist')
assert.equal(config.testRecipient, undefined)
assert(isAbsolute(config.captureDir))
const output = dirname(config.captureDir)
for (const name of ['captured.html', 'proof.json']) {
  await assert.rejects(access(join(output, name)), {code: 'ENOENT'}, 'Use a fresh evidence directory')
}
await mkdir(config.captureDir, {mode: 0o700}) // Existing captures are an error, never removed.
const provider = emailProvider(config)
assert.equal(provider.name, 'capture')
assert.equal(provider.dryRun, false)
const pool = new pg.Pool({connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 3000,
  statement_timeout: 10000, max: 1})
try {
  const originalEnrollments = (await pool.query('SELECT * FROM enrollments ORDER BY id')).rows
  assert(originalEnrollments.length > 0, 'Restore a Staging snapshot, not an empty fixture database')
  assert(originalEnrollments.every(row => row.created_at < config.enrollmentCutoff), 'Cutoff must follow every restored enrollment')
  const originalSends = (await pool.query('SELECT * FROM email_sends ORDER BY id')).rows
  assert.deepEqual(originalSends, [], 'This procedure requires a snapshot with no send history; do not erase history')
  const published = visibilitySql(courseContent, {alias: 'c', parameters: []}, systemViewer)
  const courses = (await pool.query(`SELECT c.id FROM courses c WHERE c.slug='chronic-dehydration' AND ${published}`)).rows
  assert.equal(courses.length, 1)
  const courseId = courses[0].id
  assert.equal((await pool.query("SELECT count(*)::int n FROM course_emails WHERE course_id=$1 AND key='enrollment-confirmation' AND status='approved' AND trigger='enrollment'", [courseId])).rows[0].n, 1)
  const cutoff = config.enrollmentCutoff.getTime()
  assert((await pool.query('SELECT clock_timestamp() AS now')).rows[0].now.getTime() > cutoff + 1)
  const fixtures = {}
  // Atomic fixtures; user4 and every restored enrollment are left untouched.
  await pool.query('BEGIN')
  try {
    for (const [label, delta] of [['pre', -1], ['post', 1]]) {
      const email = `t101-${label}-${randomUUID()}@example.invalid`
      const user = (await pool.query("INSERT INTO users(email,name,role,disabled) VALUES($1,'Synthetic','learner',false) RETURNING id", [email])).rows[0]
      assert(user.id > 4)
      const enrollment = (await pool.query('INSERT INTO enrollments(user_id,course_id,created_at) VALUES($1,$2,$3) RETURNING id',
        [user.id, courseId, new Date(cutoff + delta)])).rows[0]
      fixtures[label] = {userId: user.id, enrollmentId: enrollment.id, email}
    }
    await pool.query('COMMIT')
  } catch (error) {await pool.query('ROLLBACK'); throw error}
  const approval = await readFile(new URL('../../emails/templates/enrollment-confirmation.approved.md', import.meta.url), 'utf8')
  const subject = approval.match(/^Subject: (.*)$/m)[1]
  const sender = approval.match(/^Sender name: (.*)$/m)[1]
  const body = approval.split('---BODY---\n')[1].split('\n---END---')[0]
    .replace('{{firstName}}', 'Synthetic').replaceAll('{{portalLink}}', `${config.serverURL}/learn/${courseId}`)
  const guardedProvider = {...provider, async send(message) {
    assert.equal(message.to.email, fixtures.post.email, 'Unexpected recipient fails the whole proof')
    return provider.send(message)
  }}
  const runs = []
  let firstSend
  let captured
  for (let run = 1; run <= 2; run++) {
    const summary = await workEmails(pool, config, guardedProvider)
    const files = (await readdir(config.captureDir)).filter(name => name.endsWith('.json'))
    assert.equal(files.length, 1)
    captured = JSON.parse(await readFile(join(config.captureDir, files[0]), 'utf8'))
    assert.equal(captured.to.email, fixtures.post.email)
    assert.equal(captured.subject, subject)
    assert.equal(captured.senderName, sender)
    assert.equal(captured.text, body)
    assert.equal(captured.html, renderEnrollmentConfirmation({firstName: 'Synthetic', origin: config.serverURL, courseId}).html)
    const sends = (await pool.query('SELECT * FROM email_sends ORDER BY id')).rows
    assert.equal(sends.length, 1, 'Zero rows for pre-cutoff and all restored enrollments')
    assert.equal(sends[0].user_id, fixtures.post.userId)
    assert.equal(sends[0].course_id, courseId)
    assert.equal(sends[0].status, 'sent')
    assert.equal(sends[0].attempts, 1)
    assert.equal(sends[0].idempotency_key, captured.idempotencyKey)
    if (run === 1) firstSend = sends
    else assert.deepEqual(sends, firstSend, 'Second run must leave the entire send row unchanged')
    const restored = (await pool.query('SELECT * FROM enrollments WHERE id <> ALL($1::int[]) ORDER BY id',
      [[fixtures.pre.enrollmentId, fixtures.post.enrollmentId]])).rows
    assert.deepEqual(restored, originalEnrollments, 'Every restored enrollment must remain unchanged')
    runs.push({run, captures: files.length, postCutoffSendRows: 1, preCutoffSendRows: 0, restoredEnrollmentSendRows: 0, summary})
  }
  await writeFile(join(output, 'captured.html'), captured.html, {mode: 0o600, flag: 'wx'})
  const proof = {verdict: 'PASS', transport: provider.name, outboundError, interfaces: ['lo'], ipv4Routes: [], ipv6Routes: [],
    noRecipientAllowlist: true, cutoff: config.enrollmentCutoff.toISOString(), courseId,
    restoredEnrollments: originalEnrollments.length, restoredSendRows: originalSends.length,
    fixtures, runs, approvedSubjectSenderTextExact: true, approvedHtmlExact: true,
    capturedHtmlSha256: createHash('sha256').update(captured.html).digest('hex')}
  await writeFile(join(output, 'proof.json'), JSON.stringify(proof, null, 2) + '\n', {mode: 0o600, flag: 'wx'})
  console.log(JSON.stringify(proof))
} finally {await pool.end()}
