import assert from 'node:assert/strict'
import test from 'node:test'
import {alignSnapshotAnswers} from '../surveys/report-snapshot.ts'
const a = {kind:'scale',label:'First',low:'Low',high:'High',key:'a'}
const b = {kind:'scale',label:'Last',low:'Low',high:'High',questionId:'b'}
const inserted = {...a,key:'new',label:'Inserted'}
test('inserted middle question receives null without shifting old answers', () => {
  assert.deepEqual(alignSnapshotAnswers([a,inserted,b],[a,b],[2,5]),[2,null,5])
})
test('unchanged snapshots preserve answers exactly, including null and text', () => {
  const questions = [a,{kind:'text',label:'Comment'}]
  const answers = [null,'original text']
  assert.strictEqual(alignSnapshotAnswers(questions,structuredClone(questions),answers),answers)
  assert.equal(alignSnapshotAnswers(questions,questions,null),null)
})
test('identity priority, historical label fallback and compatible kinds/ranges', () => {
  assert.deepEqual(alignSnapshotAnswers([{...a,label:'Renamed'},{...b,label:'Renamed last'}],[a,b],[1,4]),[1,4])
  assert.deepEqual(alignSnapshotAnswers([a],[{...a,key:undefined}],[3]),[3])
  for (const changed of [{...a,kind:'text'},{...a,max:10},{...a,key:'different'}]) {
    assert.deepEqual(alignSnapshotAnswers([changed],[a],[3]),[null])
  }
  assert.deepEqual(alignSnapshotAnswers([a],null,[3]),[null])
})
test('duplicate current keys cannot steal an existing questionId answer', () => {
  const original = {...a,key:'shared',questionId:'original',label:'Original'}
  const added = {...a,key:'shared',questionId:'new',label:'New question'}
  assert.deepEqual(alignSnapshotAnswers([added,original],[original],[4]),[null,4])
  assert.deepEqual(alignSnapshotAnswers([original,added],[original],[4]),[4,null])
  assert.deepEqual(alignSnapshotAnswers([original],[added,original],[2,4]),[4])
})
