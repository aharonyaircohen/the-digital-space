import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { getPayload } from 'payload'
import { requireSurveyQaDatabase, submitNativeSurvey } from '../staging/survey-pilot-native'

const db = requireSurveyQaDatabase()
const { default: config } = await import('../payload.config')
const payload = await getPayload({ config })
const pool = payload.db.pool
try {
  const current = await pool.query('SELECT current_database() AS name, host(inet_server_addr()) AS host')
  assert.deepEqual(current.rows[0], {name:db,host:'127.0.0.1'})
  const ready = await pool.query("SELECT to_regclass('public.enrollments') AS enrolled, to_regnamespace('survey_pilot_qa') AS existing")
  assert.equal(ready.rows[0].enrolled, 'enrollments')
  assert.equal(ready.rows[0].existing, null)
  await pool.query(await readFile(new URL('../staging/survey-pilot-persistence.sql', import.meta.url), 'utf8'))
  const password = randomBytes(24).toString('hex')
  const admin = await payload.create({collection:'users',data:{email:'fixture-admin@example.invalid',password,role:'admin'}})
  assert.equal(admin.role,'admin')
  const owner = await payload.create({collection:'users',data:{email:'learner-one@example.invalid',password,role:'learner'}})
  const outsider = await payload.create({collection:'users',data:{email:'learner-two@example.invalid',password,role:'learner'}})
  assert.equal(owner.role,'learner')
  assert.equal(outsider.role,'learner')
  const course = await payload.create({collection:'courses',data:{title:'Synthetic survey course',format:'video',state:'draft'}})
  await payload.create({collection:'lessons',data:{title:'Synthetic lesson',course:course.id,position:1,youtubeUrl:'https://youtu.be/Aa000000001'}})
  await payload.update({collection:'courses',id:course.id,data:{state:'published'}})
  const enroll = await payload.create({collection:'enrollments',data:{course:course.id,user:owner.id}})
  async function auth(email: string) {
    const session = await payload.login({collection:'users',data:{email,password}})
    assert(session.token)
    return new Headers({cookie:'payload-token='+session.token})
  }
  const adminHeaders = await auth(admin.email)
  const ownerHeaders = await auth(owner.email)
  const outsiderHeaders = await auth(outsider.email)
  const basis = await pool.query(
    "INSERT INTO survey_pilot_qa.basis(course_id,cohort_id,version,question,eligible_enrollment_ids) VALUES ($1,1,1,'Synthetic scale',ARRAY[$2::int]) RETURNING id",
    [course.id,enroll.id],
  )
  const assignments = await pool.query(
    "INSERT INTO survey_pilot_qa.assignment(basis_id,phase,is_open) VALUES ($1,'before',true),($1,'after',true) RETURNING id,phase",
    [basis.rows[0].id],
  )
  const before = assignments.rows.find((x: {phase:string}) => x.phase === 'before').id
  const after = assignments.rows.find((x: {phase:string}) => x.phase === 'after').id
  assert.equal(await submitNativeSurvey(payload,new Headers(),{assignmentId:before,score:2}),'unavailable')
  assert.equal(await submitNativeSurvey(payload,adminHeaders,{assignmentId:before,score:2}),'unavailable')
  assert.equal(await submitNativeSurvey(payload,outsiderHeaders,{assignmentId:before,score:2}),'unavailable')
  const result = await Promise.all([2,2].map(score=>submitNativeSurvey(payload,ownerHeaders,{assignmentId:before,score})))
  assert.deepEqual(result.sort(),['duplicate','inserted'])
  await payload.delete({collection:'enrollments',id:enroll.id})
  assert.equal(await submitNativeSurvey(payload,ownerHeaders,{assignmentId:after,score:4}),'unavailable')
  assert.equal((await pool.query('SELECT count(*) AS count FROM survey_pilot_qa.answer')).rows[0].count,'1')
  console.log('PASS native synthetic Payload session, real enrollment, duplicate and revoked session')
} finally {
  await pool.end()
}
