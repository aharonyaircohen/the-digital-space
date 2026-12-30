import assert from 'node:assert/strict'
import {parse} from 'csv-parse/sync'
import {getPayload, handleEndpoints, type Payload} from 'payload'
import config from '../payload.config'
import {addSuppression, clearSuppression, countActiveSuppressions, findActiveSuppression} from '../emails/suppression'
import {lockSuppressionAddressSql, normalizeEmailAddress} from '../emails/normalize-address'
import {buildPayersCsv} from '../landing/export'
import {latestMarketingOptInByEmail, marketingOptInVersion, marketingOptInWording} from '../landing/marketing-opt-in'
import {assertConfirmationProofEnvironment, enrollmentConfirmationDbProof} from './enrollment-confirmation-db-proof.ts'

assertConfirmationProofEnvironment()
const payload = await getPayload({config})
const stamp = Date.now().toString(36)
const address = (label: string) => `suppression-${label}-${stamp}@example.invalid`

async function suppressionLifecycleProof(payload: Payload) {
  const db = payload.db.pool
  const email = address('lifecycle')
  const baseline = await countActiveSuppressions(db)
  const added = await addSuppression(db, {email: `  ${email.toUpperCase()}  `, reason: 'manual', note: 'Synthetic suppression'})
  assert.equal(added.email, email)
  assert.equal(added.reason, 'manual')
  assert.equal((await findActiveSuppression(db, `\t${email.toUpperCase()}\n`))?.id, added.id)
  assert.equal(await countActiveSuppressions(db), baseline + 1)
  await assert.rejects(addSuppression(db, {email, reason: 'manual'}),
    (error: {status?: number; message?: string}) => error.status === 409 && /כבר ברשימת החסימה/.test(error.message ?? ''))
  await clearSuppression(db, {id: added.id, note: 'Synthetic removal'})
  assert.equal(await findActiveSuppression(db, email), null)
  assert.equal(await countActiveSuppressions(db), baseline)
  const {rows: [audit]} = await db.query('SELECT cleared_at, cleared_note FROM email_suppressions WHERE id=$1', [added.id])
  assert.ok(audit.cleared_at)
  assert.equal(audit.cleared_note, 'Synthetic removal')
  const readded = await addSuppression(db, {email, reason: 'manual'})
  assert.notEqual(readded.id, added.id)
  const {rows: history} = await db.query('SELECT cleared_at IS NULL AS active FROM email_suppressions WHERE email=$1 ORDER BY id', [email])
  assert.deepEqual(history.map(row => row.active), [false, true])

  const complaint = await addSuppression(db, {email: address('complaint'), reason: 'complaint', note: 'Synthetic complaint'})
  await assert.rejects(clearSuppression(db, {email: complaint.email}), /תלונת ספאם/)
  assert.equal((await findActiveSuppression(db, complaint.email))?.id, complaint.id)
  await clearSuppression(db, {email: complaint.email, confirm: true, note: 'Synthetic confirmation'})
  assert.equal(await findActiveSuppression(db, complaint.email), null)
  const {rows: [complaintAudit]} = await db.query('SELECT cleared_at, cleared_note, reason, note FROM email_suppressions WHERE id=$1', [complaint.id])
  assert.ok(complaintAudit.cleared_at)
  assert.equal(complaintAudit.cleared_note, 'Synthetic confirmation')
  assert.equal(complaintAudit.reason, 'complaint')
  assert.equal(complaintAudit.note, 'Synthetic complaint')
  await assert.rejects(addSuppression(db, {email: 'not-an-email', reason: 'manual'}), /כתובת המייל אינה תקינה/)
  await assert.rejects(addSuppression(db, {email: address('invalid-reason'), reason: 'other'}),
    (error: {status?: number}) => error.status === 400)
  console.log('PASS suppressionLifecycleProof: normalized add/find/count, duplicate 409, clear/readd history, complaint confirmation and retained audit, validation')
}

async function marketingAndCsvProof(payload: Payload) {
  const db = payload.db.pool
  const email = address('marketing')
  const course = await payload.create({collection: 'courses', data: {
    title: 'Synthetic marketing snapshot', slug: 'suppression-marketing-' + stamp, format: 'video', state: 'draft',
  }})
  await db.query(`INSERT INTO course_consents
    (first_name,last_name,email,course_id,slug,wording_version,wording,marketing_opt_in,marketing_wording_version,marketing_wording)
    VALUES ('Synthetic','Fixture',$1,$2,'masa-banishima','v1','Synthetic wording',true,$3,$4)`,
  [email, course.id, marketingOptInVersion, marketingOptInWording])
  assert.deepEqual((await latestMarketingOptInByEmail(db, [email])).get(email), {email, optedIn: true})
  await addSuppression(db, {email, reason: 'invalid'})
  let queries = 0
  const countingDb = new Proxy(db, {get(target, property, receiver) {
    if (property === 'query') return (...args: unknown[]) => {
      queries++
      return Reflect.apply(target.query, target, args)
    }
    return Reflect.get(target, property, receiver)
  }})
  assert.deepEqual((await latestMarketingOptInByEmail(countingDb, [`  ${email.toUpperCase()}  `])).get(email), {email, optedIn: false})
  assert.equal(queries, 1, 'suppression-aware marketing snapshot uses one actual SQL query')
  const reference = 'suppression-csv-' + stamp
  await db.query(`INSERT INTO payments
    (provider,transaction_id,asmachta,payer_name,payer_email,login_email,course_id,outcome,approve_status,paid_at)
    VALUES ('grow',$1,$1,'Synthetic payer',$2,$2,$3,'enrolled','not_configured',now())`, [reference, email, course.id])
  const csvRow = async () => {
    const rows = parse(await buildPayersCsv(db), {columns: true, bom: true}) as Array<Record<string, string>>
    const matches = rows.filter(row => row.Reference === reference)
    assert.equal(matches.length, 1)
    assert.equal(matches[0]['Login email'], email)
    return matches[0]
  }
  assert.equal((await csvRow())['Marketing consent'], 'No')
  await clearSuppression(db, {email})
  assert.deepEqual((await latestMarketingOptInByEmail(db, [email])).get(email), {email, optedIn: true})
  assert.equal((await csvRow())['Marketing consent'], `Yes, ${email}`)
  console.log('PASS marketingAndCsvProof: real one-query snapshot overrides stored opt-in, CSV No, clear restores snapshot and CSV Yes')
}

async function normalizationParityProof(payload: Payload) {
  for (const [sample, expected] of [
    ['  User@Example.INVALID  ', 'user@example.invalid'],
    ['\tUser@Example.INVALID\n', 'user@example.invalid'],
    ['User@Example.INVALID', 'user@example.invalid'],
    ['\u2003User@Example.INVALID\u2003', '\u2003user@example.invalid\u2003'],
    ['\u00A0User@Example.INVALID\u00A0', '\u00A0user@example.invalid\u00A0'],
    ['İÉß@Example.INVALID', 'İÉß@example.invalid'],
  ]) {
    const {rows: [row]} = await payload.db.pool.query('SELECT normalize_email_address($1) AS value', [sample])
    assert.equal(row.value, normalizeEmailAddress(sample), sample)
    assert.equal(row.value, expected, sample)
  }
  console.log('PASS normalizationParityProof: SQL/JS ASCII whitespace and case, preserved Unicode whitespace and letters')
}

async function collectionSuppressionProof(payload: Payload) {
  const db = payload.db.pool
  const adminEmail = process.env.ADMIN_EMAIL || 'admin@proof.invalid'
  const adminPassword = process.env.ADMIN_PASSWORD || process.env.PROOF_ADMIN_PASSWORD
  assert.ok(adminPassword, 'PROOF_ADMIN_PASSWORD is required for REST duplicate coverage')
  const {token} = await payload.login({collection: 'users', data: {email: adminEmail, password: adminPassword}})
  const origin = 'https://test.example.invalid'
  const create = (email: string) => handleEndpoints({config, path: '/admin/api/email-suppressions',
    request: new Request(origin + '/admin/api/email-suppressions', {method: 'POST',
      headers: {'content-type': 'application/json', authorization: `JWT ${token}`, origin},
      body: JSON.stringify({email, reason: 'manual', note: 'Synthetic REST proof'}),
    }),
  })
  const email = address('rest')
  const created = await create(email)
  assert.equal(created.status, 201)
  const body = await created.json()
  assert.equal(body.doc.email, email)
  const duplicate = await create(`  ${email.toUpperCase()}  `)
  assert.equal(duplicate.status, 409)
  const duplicateBody = await duplicate.json()
  assert.equal(duplicateBody.message ?? duplicateBody.errors?.[0]?.message, 'The address is already suppressed.')
  const {rows: [restAudit]} = await db.query('SELECT created_by_id FROM email_suppressions WHERE email=$1', [email])
  const admin = await payload.find({collection: 'users', where: {email: {equals: adminEmail}}, limit: 1})
  assert.equal(restAudit.created_by_id, admin.docs[0].id)

  const waitingEmail = address('collection-lock')
  const holder = await db.connect()
  let creating: Promise<{email: string}> | undefined
  try {
    await holder.query('BEGIN')
    await holder.query(lockSuppressionAddressSql, [waitingEmail])
    creating = payload.create({collection: 'email-suppressions', overrideAccess: true,
      data: {email: waitingEmail, reason: 'manual', note: 'Synthetic lock wait'}})
    const settled = await Promise.race([
      creating.then(() => 'settled', () => 'settled'),
      new Promise(resolve => setTimeout(() => resolve('waiting'), 250)),
    ])
    assert.equal(settled, 'waiting', 'collection writes share the dispatch advisory lock')
    await holder.query('COMMIT')
    assert.equal((await creating).email, waitingEmail)
  } finally {
    await holder.query('ROLLBACK')
    holder.release()
    if (creating) await creating.catch(() => {})
  }

  const concurrentEmail = address('concurrent')
  const attempts = await Promise.allSettled([
    payload.create({collection: 'email-suppressions', overrideAccess: true,
      data: {email: `  ${concurrentEmail.toUpperCase()}  `, reason: 'manual'}}),
    payload.create({collection: 'email-suppressions', overrideAccess: true,
      data: {email: concurrentEmail, reason: 'manual'}}),
  ])
  assert.equal(attempts.filter(result => result.status === 'fulfilled').length, 1)
  assert.equal(attempts.filter(result => result.status === 'rejected').length, 1)
  const {rows} = await db.query('SELECT id FROM email_suppressions WHERE email=$1 AND cleared_at IS NULL', [concurrentEmail])
  assert.equal(rows.length, 1)
  console.log('PASS collectionSuppressionProof: authenticated normalized REST duplicate 409, creator audit, dispatch lock and concurrent active uniqueness')
}

try {
  await suppressionLifecycleProof(payload)
  await marketingAndCsvProof(payload)
  await normalizationParityProof(payload)
  await collectionSuppressionProof(payload)
  await enrollmentConfirmationDbProof(payload)
} finally {
  await payload.destroy()
}
