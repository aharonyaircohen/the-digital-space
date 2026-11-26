// Run against disposable PostgreSQL after applying the migrations. No YouTube requests.
import assert from 'node:assert/strict'
import { getPayload } from 'payload'
import config from '../payload.config'
import { demoVideoDescription, demoVideos, demoVideoTitle, replaceRetiredDemoVideo, youtubeWatch } from '../staging/video-fixtures'

const payload = await getPayload({config})
try {
  assert.equal((await payload.count({collection: 'courses'})).totalDocs, 0, 'Use an empty throwaway database')
  const [position, title, replacement] = demoVideos[2]
  const oldUrl = youtubeWatch('D6Ac5JpCHmI')
  const course = await payload.create({collection: 'courses', data: {
    title: demoVideoTitle, description: demoVideoDescription, format: 'video', state: 'draft',
  }})
  const lesson = await payload.create({collection: 'lessons', data: {title, position, course: course.id, youtubeUrl: oldUrl}})
  const otherCourse = await payload.create({collection: 'courses', data: {
    title: 'Other course with same video', format: 'video', state: 'draft',
  }})
  const otherLesson = await payload.create({collection: 'lessons', data: {title, position, course: otherCourse.id, youtubeUrl: oldUrl}})
  await payload.update({collection: 'courses', id: course.id, data: {state: 'published'}})
  await payload.update({collection: 'courses', id: otherCourse.id, data: {state: 'published'}})
  const lessonURL = async (id: number) => (await payload.findByID({collection: 'lessons', id})).youtubeUrl
  assert.equal(await replaceRetiredDemoVideo(payload, otherCourse.id), false)
  assert.equal(await replaceRetiredDemoVideo(payload, course.id), true)
  assert.equal(await lessonURL(lesson.id), youtubeWatch(replacement))
  assert.equal(await replaceRetiredDemoVideo(payload, course.id), false)
  assert.equal(await lessonURL(otherLesson.id), oldUrl)
  const manualUrl = youtubeWatch('M7lc1UVf-VE')
  await payload.update({collection: 'lessons', id: lesson.id, data: {youtubeUrl: manualUrl}})
  assert.equal(await replaceRetiredDemoVideo(payload, course.id), false)
  assert.equal(await lessonURL(lesson.id), manualUrl)
  await payload.update({collection: 'lessons', id: lesson.id, data: {youtubeUrl: oldUrl, position: position + 1}})
  assert.equal(await replaceRetiredDemoVideo(payload, course.id), false)
  assert.equal(await lessonURL(lesson.id), oldUrl)
  console.log('PASS exact retired fixture only, repeat no-op, other course and editor changes preserved')
} finally {
  const pool = payload.db.pool
  await payload.destroy()
  await pool.end()
}
