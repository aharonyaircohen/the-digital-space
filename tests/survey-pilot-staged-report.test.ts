import assert from 'node:assert/strict'
import { test } from 'node:test'
import { summarizeStagedSurvey } from '../collections/survey-pilot-staged-report'

type Row = Parameters<typeof summarizeStagedSurvey>[1][number]
const survey = {versionId:2,courseId:9,cohortId:17,question:'Synthetic scale',eligibleEnrollmentIds:[101,102]}
const basis = {survey,duringOptions:[1,2]}
const common = {versionId:2,courseId:9,cohortId:17}
const before: Row = {...common,enrollmentId:101,phase:'before',score:2}
const during: Row = {...common,enrollmentId:102,phase:'during',score:3,optionId:2}
const after: Row = {...common,enrollmentId:101,phase:'after',score:4}

test('separates midpoint choices and keeps the fixed denominator and endpoint pairing', () => {
  assert.deepEqual(summarizeStagedSurvey(basis,[before,{...before,enrollmentId:102,score:4},during,after]),{
    before:{answered:2,eligible:2,average:3},
    during:{answered:1,eligible:2,average:3},
    after:{answered:1,eligible:2,average:4},
    paired:{count:1,beforeAverage:2,afterAverage:4},
    duringChoice:{answered:1,options:[{optionId:1,count:0},{optionId:2,count:1}]},
  })
})

test('optional unanswered midpoint and choice do not alter the denominator or pairing', () => {
  const empty = summarizeStagedSurvey(basis,[before,after])
  assert.deepEqual(empty.during,{answered:0,eligible:2,average:null})
  const onlyScore = summarizeStagedSurvey(basis,[before,after,{...during,optionId:undefined}])
  assert.equal(onlyScore.during.answered,1)
  assert.equal(onlyScore.duringChoice.answered,0)
  assert.deepEqual(onlyScore.paired,empty.paired)
})

test('fails closed on invalid/foreign answers or a duplicate instead of adjusting the report', () => {
  for (const modified of [{...during,courseId:10},{...during,cohortId:18},{...during,versionId:3},
    {...during,enrollmentId:103},{...during,score:9},{...during,optionId:3},
    {...before,optionId:2},{...during,phase:'unknown'}]) {
    assert.throws(() => summarizeStagedSurvey(basis,[modified as Row]))
  }
  assert.throws(() => summarizeStagedSurvey(basis,[during,during]),/Duplicate/)
  assert.throws(() => summarizeStagedSurvey({...basis,duringOptions:[1,1]},[]),/Invalid survey options/)
})
