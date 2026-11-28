import assert from 'node:assert/strict'
import {test} from 'node:test'
import {stagedMidpointDisplay as view} from '../collections/survey-pilot-staged-view'
import {summarizeStagedSurvey} from '../collections/survey-pilot-staged-report'

const basis={survey:{versionId:2,courseId:9,cohortId:17,question:'Synthetic scale',eligibleEnrollmentIds:[101,102,103]},duringOptions:[1,2]}
const common={versionId:2,courseId:9,cohortId:17,phase:'during' as const,score:3}
const report = summarizeStagedSurvey(basis, [
  {...common,enrollmentId:101,optionId:2}, {...common,enrollmentId:102},
])
const fixture={profile:'local-synthetic' as const,aggregate:report}

test('stages and optional choices use different denominators with no row identifiers',()=>{
  assert.deepEqual(view(fixture,true), {
    stage:{eligible:3,respondents:2,responsePercent:67,average:3},
    choice:{respondents:1,options:[{optionId:1,count:0,respondentPercent:0},{optionId:2,count:1,respondentPercent:100}]},
  })
})
test('no stage responses gives no average, percent or choice results',()=>{
  const none={profile:'local-synthetic' as const,aggregate:summarizeStagedSurvey(basis,[])}
  assert.deepEqual(view(none,true),{
    stage:{eligible:3,respondents:0,responsePercent:null,average:null},choice:{respondents:0,options:[]},
  })
  const emptyChoices={profile:'local-synthetic' as const,aggregate:summarizeStagedSurvey(basis,[{...common,enrollmentId:102}])}
  assert.deepEqual(view(emptyChoices,true)?.choice,{respondents:0,options:[]})
})
test('default off and inconsistent respondent counts fail closed',()=>{
  assert.equal(view(fixture),null)
  assert.equal(view(null,true),null)
  assert.equal(view({...fixture,aggregate:{...report,duringChoice:{...report.duringChoice,answered:3}}},true),null)
  assert.equal(view({...fixture,aggregate:{...report,duringChoice:{...report.duringChoice,options:[{optionId:2,count:0}]}}},true),null)
})
