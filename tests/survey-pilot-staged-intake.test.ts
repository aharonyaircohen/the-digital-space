import assert from 'node:assert/strict'
import {test} from 'node:test'
import {acceptStagedSurveyAnswer as accept} from '../collections/survey-pilot-staged-intake'
import {summarizeStagedSurvey} from '../collections/survey-pilot-staged-report'

const basis={survey:{versionId:2,courseId:9,cohortId:17,question:'Synthetic scale',eligibleEnrollmentIds:[101,102]},duringOptions:[1,2]}
const grant={id:102,courseId:9,cohortId:17,active:true}
const middle={phase:'during',score:3,optionId:2}
test('accepts exactly one midpoint response, reopen keeps duplicate protection, optional choice is independent',()=>{
  const entry=accept(basis,'during',[],grant,middle)
  assert.ok(entry.ok && Object.isFrozen(entry.answer))
  assert.deepEqual(accept(basis,null,[entry.answer],grant,middle),{ok:false,reason:'unavailable'})
  assert.deepEqual(accept(basis,'during',[entry.answer],grant,middle),{ok:false,reason:'duplicate'})
  assert.deepEqual(summarizeStagedSurvey(basis,[entry.answer]).duringChoice,{answered:1,options:[{optionId:1,count:0},{optionId:2,count:1}]})
  const noChoice=accept(basis,'during',[],grant,{phase:'during',score:3})
  assert.ok(noChoice.ok && !('optionId' in noChoice.answer))
})
test('wrong phase, revoked or foreign grant, unknown choice and source shape yield no answer',()=>{
  for(const changed of [{...grant,active:false},{...grant,courseId:8},{...grant,cohortId:18},{...grant,id:103}]) {
    assert.deepEqual(accept(basis,'during',[],changed,middle),{ok:false,reason:'unavailable'})
  }
  assert.deepEqual(accept(basis,'before',[],grant,middle),{ok:false,reason:'unavailable'})
  for(const bad of [{...middle,optionId:9},{...middle,optionId:'2'},{...middle,score:'3'},{...middle,phase:'after'}]) {
    assert.deepEqual(accept(basis,'during',[],grant,bad),{ok:false,reason:'invalid'})
  }
})
test('choosing during neither consumes before/after slots nor joins their matched pairs',()=>{
  const before=accept(basis,'before',[],grant,{phase:'before',score:2})
  assert.ok(before.ok)
  const other=accept(basis,'during',[before.answer],{...grant,id:101},middle)
  assert.ok(other.ok)
  const after=accept(basis,'after',[before.answer,other.answer],grant,{phase:'after',score:4})
  assert.ok(after.ok)
  assert.deepEqual(summarizeStagedSurvey(basis,[before.answer,other.answer,after.answer]).paired,
    {count:1,beforeAverage:2,afterAverage:4})
})
