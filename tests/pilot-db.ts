import assert from 'node:assert/strict'
import { getPayload } from 'payload'
import config from '../payload.config'
import { seedPilotFixture } from '../staging/pilot-fixture'

const payload = await getPayload({config, disableOnInit:true})
try {
  const [a,b] = await Promise.all([seedPilotFixture(payload),seedPilotFixture(payload)])
  assert.deepEqual(a,b)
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
} finally { await payload.destroy() }
