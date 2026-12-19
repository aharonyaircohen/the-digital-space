import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import path from 'node:path'
import {syntheticPdf} from '../staging/bootstrap-synthetic-courses'
import {copySyntheticDiskMedia} from '../staging/synthetic-media'
import { getPayload } from 'payload'
import config from '../payload.config'
import { seedPilotFixture } from '../staging/pilot-fixture'

const payload = await getPayload({config, disableOnInit:true})
try {
  const countPilot = () => payload.count({collection:'courses', where:{slug:{equals:'pilot-synthetic-course'}}})
  delete process.env.PILOT_SEED_CONFIRM
  assert.equal((await countPilot()).totalDocs,0)
  await assert.rejects(seedPilotFixture(payload), /Pilot seed refused/)
  process.env.PILOT_SEED_CONFIRM = 'wrong-database'
  await assert.rejects(seedPilotFixture(payload), /Pilot seed refused/)
  assert.equal((await countPilot()).totalDocs,0)
  const {rows:[database]} = await payload.db.pool.query('SELECT current_database() AS name')
  process.env.PILOT_SEED_CONFIRM = database.name
  const [a,b] = await Promise.all([seedPilotFixture(payload),seedPilotFixture(payload)])
  assert.deepEqual(a,b)
  const mediaBefore = (await payload.find({collection:'media',where:{course:{equals:a.courseId}},depth:0})).docs[0]
  assert.match(mediaBefore.filename!, /-course-hub-pilot-synthetic\.pdf$/)
  const storedPath = path.join(process.env.PAYLOAD_MEDIA_DIR!, mediaBefore.filename!)
  assert.deepEqual(await readFile(storedPath), syntheticPdf)
  await assert.rejects(copySyntheticDiskMedia(process.env.PAYLOAD_MEDIA_DIR!, mediaBefore.filename!, Buffer.from('different retained bytes')), /differs/)
  assert.deepEqual(await readFile(storedPath), syntheticPdf)
  assert.equal(a.mediaPath, '/api/media/file/' + encodeURIComponent(mediaBefore.filename!))
  assert.deepEqual(await seedPilotFixture(payload), a)
  assert.deepEqual(await readFile(storedPath), syntheticPdf)
  assert.equal((await payload.find({collection:'media',where:{course:{equals:a.courseId}},depth:0})).docs[0].id, mediaBefore.id)
  const course = await payload.findByID({collection:'courses',id:a.courseId})
  assert.equal(course.state,'published')
  assert.equal(course.surveyEnabled,true)
  for (const collection of ['enrollments','lessons','media'] as const) {
    const count = await payload.count({collection,where:{course:{equals:a.courseId}}})
    assert.equal(count.totalDocs,collection === 'media' ? 1 : 2)
  }
  const users = await payload.count({collection:'users',where:{email:{in:['pilot-learner-1@example.invalid','pilot-learner-2@example.invalid']}}})
  assert.equal(users.totalDocs,2)
  console.log('PASS pilot fixtures seed twice without duplicating learners, lessons, enrollments or protected media.')
  console.log('PILOT_FIXTURE ' + JSON.stringify(a))
} finally { await payload.destroy() }
