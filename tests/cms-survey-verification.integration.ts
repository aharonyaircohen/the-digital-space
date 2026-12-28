import {randomBytes} from 'node:crypto'
import assert from 'node:assert/strict'
import type {Payload, PayloadRequest} from 'payload'
import {surveyParityVerification} from '../surveys/verification-endpoints.ts'
import {seedSurveyFixture} from '../staging/survey-fixture.ts'
import {readPlacement} from '../surveys/runtime.ts'
import {minimalPDF} from './fixture-pdf.mjs'

/** Called only by the existing isolated Phase3 PostgreSQL/Payload proof. */
export async function verifySurveyHttpSupport(payload: Payload, adminId: number, learnerId: number) {
  const pool=payload.db.pool
  const req=(user: unknown, query='', db=pool) => Object.assign(new Request('http://localhost/admin/api/survey-parity-verify'+query),
    {user,payload:{db:{pool:db}}}) as unknown as PayloadRequest
  const actor={id:adminId,collection:'users',role:'admin',disabled:false}
  // Capture all public tables (including audit/evidence/preferences), not only row counts.
  const fingerprint=async()=>{
    const tables=(await pool.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).rows
    const result: Record<string,unknown>={}
    for(const {tablename} of tables) {
      const escaped='"'+tablename.replaceAll('"','""')+'"'
      result[tablename]=(await pool.query(`SELECT md5(COALESCE(string_agg(to_jsonb(t)::text,E'\\n' ORDER BY to_jsonb(t)::text),'')) AS hash FROM ${escaped} t`)).rows[0].hash
    }
    return result
  }
  const before=await fingerprint()
  for(const user of [null,{...actor,role:'learner',id:learnerId},{...actor,disabled:true},{...actor,id:learnerId}]) {
    assert.equal((await surveyParityVerification(req(user))).status,403)
  }
  assert.equal((await surveyParityVerification(req({...actor,role:'learner',id:learnerId},'?userId='+adminId))).status,403)
  const response=await surveyParityVerification(req(actor))
  assert.equal(response.status,200)
  const proof=await response.json()
  assert.equal(proof.ok,true)
  assert.deepEqual(Object.keys(proof).sort(),['catalog','ok','parity','state'])
  assert.equal(proof.parity.changed,0)
  assert.equal(proof.parity.unmatched,0)
  // Inject a programming regression after READ ONLY begins: PostgreSQL itself
  // must reject even a zero-row UPDATE. The HTTP boundary must sanitize it.
  let rejected=false, released=false
  const injected={query:pool.query.bind(pool),connect:async()=>{
    const db=await pool.connect()
    return {query:async (text: string, values?: unknown[])=>{
      if(text.startsWith('SELECT mode,')) {
        try {await db.query('UPDATE users SET name=name WHERE false')} catch(error) {
          rejected=(error as {code?:string}).code==='25006';throw error
        }
      }
      return db.query(text,values)
    },release(){released=true;db.release()}}
  }} as unknown as typeof pool
  const failed=await surveyParityVerification(req(actor,'',injected))
  assert.equal(failed.status,503)
  assert.deepEqual(await failed.json(),{error:'Parity verification unavailable'})
  assert.ok(rejected && released,'DB enforces READ ONLY and releases aborted connection')
  assert.deepEqual(await fingerprint(),before,'Verification and denials cause zero mutations across all public tables')

  // Fixed fixture targets one existing, explicitly synthetic active learner.
  let learner
  do {
    learner=await payload.create({collection:'users',data:{email:`phase3-qa-seed-${Date.now()}-${Math.random()}@example.test`,
      password:randomBytes(24).toString('base64url'),name:'Fixture',role:'learner',testUser:true,disabled:false}})
  } while(learner.id<=4)
  const env={APP_ENV:'staging',RENDER:'true',RENDER_SERVICE_ID:'srv-dc3hk5gu01pc73emb7n0',
    RENDER_EXTERNAL_HOSTNAME:'course-hub-private-preview.onrender.com',DATABASE_URL:'postgres://fixture:fixture@dpg-dcnam6lckfvc73db38e0-a/course_hub_private_preview_db_20261225',
    EMAIL_SENDING_ENABLED:'false',CMS_SURVEY_QA_FIXTURE_ENABLED:'true',CMS_SURVEY_QA_LEARNER_ID:String(learner.id)}
  await assert.rejects(seedSurveyFixture(pool,learner.id,env),/Forbidden/)
  const [first,second]=await Promise.all([seedSurveyFixture(pool,adminId,env),seedSurveyFixture(pool,adminId,env)])
  assert.deepEqual(first,second,'Concurrent retries return exactly the same synthetic identities')
  assert.equal(first.lessonPath,`/learn/${first.courseId}/${first.lessonId}`)
  const seeded=await fingerprint()
  assert.deepEqual(await seedSurveyFixture(pool,adminId,env),first)
  assert.deepEqual(await fingerprint(),seeded,'Idempotent retry does not update records or add audit rows')
  assert.ok(await readPlacement(pool,learner.id,{standaloneSlug:'cms-phase3-qa'}))
  assert.ok(await readPlacement(pool,learner.id,{assignment:first.lessonAssignmentId}))
  assert.equal(await readPlacement(pool,learnerId,{assignment:first.lessonAssignmentId}),null,'Fixture grants no lesson access to other learners')
  const invalidLearner={...env,CMS_SURVEY_QA_LEARNER_ID:String(adminId)}
  await assert.rejects(seedSurveyFixture(pool,adminId,invalidLearner))
  // A normal lesson edit must not turn synthetic-only QA into a media/provider
  // fixture. Seed retries refuse both references without repairing the lesson.
  const pdf=Buffer.from(await minimalPDF().arrayBuffer())
  const media=await payload.create({collection:'media',data:{course:first.courseId},
    file:{name:'phase3-qa-fixture.pdf',data:pdf,size:pdf.length,mimetype:'application/pdf'}})
  await payload.update({collection:'lessons',id:first.lessonId,data:{attachment:media.id}})
  const attached=await fingerprint()
  await assert.rejects(seedSurveyFixture(pool,adminId,env),/identity conflict/)
  assert.deepEqual(await fingerprint(),attached,'Attached media is refused without repair or audit writes')
  await payload.update({collection:'lessons',id:first.lessonId,data:{attachment:null}})
  await pool.query('UPDATE lessons SET youtube_url=$2 WHERE id=$1',[first.lessonId,'https://www.youtube.com/watch?v=dQw4w9WgXcQ'])
  const provider=await fingerprint()
  await assert.rejects(seedSurveyFixture(pool,adminId,env),/identity conflict/)
  assert.deepEqual(await fingerprint(),provider,'Provider reference is refused without repair')
  await pool.query('UPDATE lessons SET youtube_url=NULL WHERE id=$1',[first.lessonId])
  // Colliding owned slug is never repaired or overwritten, and rolls back fully.
  await pool.query("UPDATE courses SET description='collision' WHERE id=$1",[first.courseId])
  const collision=await fingerprint()
  await assert.rejects(seedSurveyFixture(pool,adminId,env),/identity conflict/)
  assert.deepEqual(await fingerprint(),collision)
  console.log('PASS admin HTTP parity authorization/IDOR, PostgreSQL READ ONLY enforcement, all-table fingerprints, atomic concurrent staging fixture/idempotency and collision refusal')
}
