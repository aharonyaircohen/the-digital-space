import assert from 'node:assert/strict'
import test from 'node:test'
import {readProgress, changeProgress} from '../collections/learner-progress.ts'

const a = {id: 10, userId: 1, courseId: 100, active: true}
const b = {id: 11, userId: 2, courseId: 100, active: true}
const c = {id: 12, userId: 1, courseId: 200, active: true}
const lessons = [1,2,3,4].map(id => ({id, courseId: id === 4 ? 200 : 100, position: id, available: true}))
test('explicit mark, repeat and undo preserve the first available unfinished lesson', () => {
  assert.deepEqual(readProgress(a, lessons, []), {done:[],total:3,percent:0,target:{kind:'lesson',id:1}})
  const one = changeProgress(a, lessons, [], 1, 'mark')
  assert.equal(changeProgress(a, lessons, one, 1, 'mark'), one)
  assert.deepEqual(readProgress(a, lessons, one), {done:[1],total:3,percent:33,target:{kind:'lesson',id:2}})
  assert.deepEqual(changeProgress(a, lessons, one, 1, 'unmark'), [])
  assert.equal(changeProgress(a, lessons, one, 3, 'open'), null)
})
test('other learner, course and replacement enrollment never inherit results', () => {
  const one = changeProgress(a, lessons, [], 1, 'mark')
  assert.deepEqual(readProgress(b, lessons, one).done, [])
  assert.deepEqual(readProgress(c, lessons, one).done, [])
  assert.equal(changeProgress(c, lessons, one, 1, 'mark'), null)
  assert.deepEqual(readProgress({...a,id:13}, lessons, one).done, [])
  assert.deepEqual(readProgress({...a,userId:2}, lessons, one).done, [])
  assert.equal(readProgress({...a,active:false}, lessons, one), null)
  assert.equal(changeProgress({...a,active:false}, lessons, one, 1, 'unmark'), null)
})
test('availability and order recalculate the count and destination safely', () => {
  const all = [1,2,3].reduce((rows,id) => changeProgress(a, lessons, rows, id, 'mark'), [])
  assert.deepEqual(readProgress(a, lessons, all), {done:[1,2,3],total:3,percent:100,target:{kind:'course'}})
  const added = [...lessons, {id:5,courseId:100,position:0,available:true}]
  assert.deepEqual(readProgress(a, added, all), {done:[1,2,3],total:4,percent:75,target:{kind:'lesson',id:5}})
  const reorder = lessons.map(lesson => ({...lesson, position:-lesson.position, available:lesson.id !== 2}))
  assert.deepEqual(readProgress(a, reorder, all).done, [3,1])
  assert.deepEqual(readProgress(a, reorder, []).target, {kind:'lesson',id:3})
  assert.deepEqual(readProgress(a, [], all), {done:[],total:0,percent:null,target:null})
})
