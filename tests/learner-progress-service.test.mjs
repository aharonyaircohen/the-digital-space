import assert from 'node:assert/strict'
import test from 'node:test'
import {readLearnerProgress, writeLearnerProgress} from '../staging/learner-progress-service.ts'

const owner = {userId:1,role:'learner'}
const other = {userId:2,role:'learner'}
const lesson = {id:3,courseId:10,position:1,available:true}
const foreign = {id:4,courseId:20,position:2,available:true}
function fixture() {
  const grant = {id:5,userId:1,courseId:10,active:true}
  const rows = new Map()
  let writes = 0
  const tx = {
    async resolve() {return {enrollment:{...grant},lessons:[lesson,foreign],completions:[...rows.values()]}},
    async mark(row) {
      writes++
      const key = row.enrollmentId + ':' + row.lessonId
      const current = rows.get(key)
      if (current && (current.userId !== row.userId || current.courseId !== row.courseId)) return 'conflict'
      rows.set(key,row)
      return 'marked'
    },
    async unmark(row) {
      writes++
      const key = row.enrollmentId + ':' + row.lessonId
      const current = rows.get(key)
      if (current && (current.userId !== row.userId || current.courseId !== row.courseId)) return 'conflict'
      rows.delete(key)
      return 'unmarked'
    },
  }
  return {grant, rows, get writes() {return writes}, async transaction(fn) {return fn(tx)}}
}
test('uses the existing enrollment stamp and repeated explicit commands do not multiply completions', async () => {
  const store = fixture()
  const input = {courseId:10,lessonId:3,command:'mark',userId:99,enrollmentId:99}
  const expected = {ok:true,progress:{done:[3],total:1,percent:100,target:{kind:'course'}}}
  assert.deepEqual(await writeLearnerProgress(store,owner,input),expected)
  assert.deepEqual(await writeLearnerProgress(store,owner,input),expected)
  assert.deepEqual([...store.rows.values()],[{enrollmentId:5,userId:1,courseId:10,lessonId:3}])
  assert.deepEqual((await writeLearnerProgress(store,owner,{...input,command:'unmark'})).progress.done,[])
})
test('rejects foreign actor, foreign lesson, foreign course, guest and revoke without writes', async () => {
  const store = fixture()
  const input = {courseId:10,lessonId:3,command:'mark'}
  for (const [actor,payload] of [[other,input],[null,input],[{...owner,role:'admin'},input],
    [owner,{...input,courseId:20}],[owner,{...input,lessonId:4}],[owner,{...input,command:'open'}]]) {
    assert.deepEqual(await writeLearnerProgress(store,actor,payload),{ok:false})
  }
  assert.equal(await readLearnerProgress(store,other,10),null)
  assert.equal(await readLearnerProgress(store,owner,20),null)
  store.grant.active=false
  assert.equal(await readLearnerProgress(store,owner,10),null)
  assert.deepEqual(await writeLearnerProgress(store,owner,input),{ok:false})
  assert.equal(store.writes,0)
})
test('refuses to adopt a stored completion with a mismatched ownership stamp', async () => {
  const store = fixture()
  store.rows.set('5:3',{enrollmentId:5,userId:2,courseId:10,lessonId:3})
  assert.deepEqual((await readLearnerProgress(store,owner,10)).done,[])
  assert.deepEqual(await writeLearnerProgress(store,owner,{courseId:10,lessonId:3,command:'mark'}),{ok:false})
  assert.deepEqual(await writeLearnerProgress(store,owner,{courseId:10,lessonId:3,command:'unmark'}),{ok:false})
  assert.equal(store.rows.get('5:3').userId,2)
})
