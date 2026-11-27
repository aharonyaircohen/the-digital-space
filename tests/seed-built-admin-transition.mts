import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { getPayload } from 'payload'

const url = new URL(process.env.DATABASE_URL || 'invalid:')
assert.equal(process.env.NODE_ENV,'production')
assert.equal(process.env.PAYLOAD_LOCAL_BENCHMARK,'1')
assert.equal(process.env.SURVEY_ADMIN_PRODUCTION_DIAGNOSTIC,'1')
assert(!process.env.RENDER && !process.env.PAYLOAD_RENDER_STAGING)
assert.equal(url.hostname,'127.0.0.1')
assert.match(url.pathname,/^\/course_survey_qa_[a-f0-9]{16}$/)
for (const key of ['SURVEY_NATIVE_LOCAL_PROOF','SURVEY_NATIVE_ADMIN_PROOF','PROGRESS_NATIVE_LOCAL_PROOF','GOOGLE_LEARNER_PILOT','GOOGLE_ADMIN_PILOT']) assert(!process.env[key])
const {default:config} = await import('../payload.config')
const payload = await getPayload({config, disableOnInit:true})
const pool = payload.db.pool
try {
  const check = await pool.query(`SELECT current_database() AS name, host(inet_server_addr()) AS host,
    (SELECT count(*)::int FROM public.payload_migrations WHERE batch>=0) AS prior,
    (SELECT count(*)::int FROM public.payload_migrations WHERE batch=-1) AS pushed,
    to_regnamespace('survey_pilot_qa') AS survey, to_regnamespace('learner_progress_qa') AS progress`)
  assert.deepEqual(check.rows[0],{name:url.pathname.slice(1),host:'127.0.0.1',prior:5,pushed:0,survey:null,progress:null})
  assert.equal((await payload.count({collection:'users'})).totalDocs,0)
  const password = randomBytes(24).toString('hex')
  const admin = await payload.create({collection:'users',data:{email:'built-admin@example.invalid',role:'admin',password}})
  const learner = await payload.create({collection:'users',data:{email:'built-learner@example.invalid',role:'learner',password}})
  assert.equal(admin.role,'admin')
  assert.equal(learner.role,'learner')
  const course = await payload.create({collection:'courses',data:{title:'Synthetic survey course',format:'video',state:'draft'}})
  await payload.create({collection:'lessons',data:{title:'Synthetic lesson',course:course.id,position:1,youtubeUrl:'https://youtu.be/Aa000000001'}})
  await payload.update({collection:'courses',id:course.id,data:{state:'published'}})
  await payload.create({collection:'enrollments',data:{course:course.id,user:learner.id}})
  assert(process.env.SURVEY_FIXTURE_FILE)
  // The diagnostic only reads the learner identity and course; secrets are never printed.
  await writeFile(process.env.SURVEY_FIXTURE_FILE,JSON.stringify({email:learner.email,course:course.id,password}),{mode:0o600,flag:'wx'})
  console.log('PASS migrated synthetic roles and course; no pilot schema or data')
} finally {
  await payload.destroy()
  await pool.end()
}
