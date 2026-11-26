import assert from 'node:assert/strict'
import test from 'node:test'
import {freezeSurvey} from '../collections/survey-pilot.ts'
import {submitSurveyAnswer, readSurveyReport} from '../staging/survey-pilot-service.ts'

const survey = freezeSurvey({versionId:1,courseId:2,cohortId:3,question:'בהירות השיעור',eligibleEnrollmentIds:[5,6]})
const learner = {userId:9,role:'learner'}
const admin = {userId:11,role:'admin'}
const enrollment = {id:5,userId:9,courseId:2,cohortId:3,active:true}
function fixture(options={}) {
  const rows = new Map()
  const tx = {
    async resolveSubmission(id) {
      return {assignment:{id, survey, phase: id === 7 ? 'before' : 'after', open:true, ...options.assignment},
        enrollment:{...enrollment, ...options.enrollment}}
    },
    async insertOnce(id, row) {
      const key = id + ':' + row.enrollmentId
      if (rows.has(key)) return 'duplicate'
      rows.set(key, row)
      return 'inserted'
    },
  }
  return { rows,
    async transaction(fn) { return fn(tx) },
    async resolveAdminReport(version, user) { return version === 1 && user === 11 ? {survey,answers:[...rows.values()]} : null },
  }
}
test('uses trusted assignment phase and delegates retry conflicts to the atomic store', async () => {
  const store = fixture()
  const result = await Promise.all([2,4].map(score => submitSurveyAnswer(store, learner, {assignmentId:7, score})))
  assert.equal(result.filter(row=>row.ok).length,1)
  assert.equal(result.find(row=>!row.ok).reason,'duplicate')
  assert.equal(store.rows.size,1)
  assert.equal(store.rows.values().next().value.phase,'before')
})
test('rejects wrong roles, ownership, assignment and revocation without writing', async () => {
  for (const [store, actor] of [[fixture(),admin],[fixture(),null],[fixture(),{...learner,userId:8}],
      [fixture({enrollment:{active:false}}),learner],[fixture({assignment:{open:false}}),learner],
      [fixture({assignment:{id:99}}),learner]]) {
    assert.deepEqual(await submitSurveyAnswer(store, actor, {assignmentId:7,score:2}),{ok:false,reason:'unavailable'})
    assert.equal(store.rows.size,0)
  }
})
test('reports require the administrator path and return only aggregates', async () => {
  const store = fixture()
  await submitSurveyAnswer(store, learner, {assignmentId:7,score:2})
  await submitSurveyAnswer(store, learner, {assignmentId:8,score:4})
  assert.equal(await readSurveyReport(store, learner, 1),null)
  assert.equal(await readSurveyReport(store, {...admin,userId:99}, 1),null)
  assert.deepEqual((await readSurveyReport(store,admin,1)).paired,{count:1,beforeAverage:2,afterAverage:4})
})
