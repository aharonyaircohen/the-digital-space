import {readFileSync} from 'node:fs'
import {sql} from '@payloadcms/db-postgres'
import {createLocalReq, type Payload, type PayloadRequest, type RequiredDataFromCollectionSlug} from 'payload'
import {loadChronicDehydrationPlan} from './chronic-dehydration-source.mjs'
import {chronicDehydrationCourseData, withSeedCoursePublication} from './seed-course-publication.ts'

function approvedTestEmail() {
  // Reuse the already-approved identity without copying it into logs or reports.
  const source = readFileSync(new URL('../docs/testing/test-user.md', import.meta.url), 'utf8')
  const match = /^- \*\*Email:\*\* `([^`]+)`/m.exec(source)
  if (!match || !/^[^\s@*]+@mail\.grokbot\.com$/.test(match[1])) throw new Error('TEST_IDENTITY_SOURCE_INVALID')
  return match[1]
}

// All content is validated before the first database write. Every operation
// below is a scoped read or create; existing records are never repaired.
export async function insertChronicDehydration(payload: Payload, req: PayloadRequest) {
  if (!await req.transactionID) throw new Error('Course seed requires a transaction')
  const plan = loadChronicDehydrationPlan()
  const email = approvedTestEmail()
  const result = {courses: 0, lessons: 0, enrollments: 0, enrollment: 'missing-user'}
  let course = (await payload.find({collection: 'courses', req, overrideAccess: true, depth: 0, limit: 1,
    where: {slug: {equals: plan.course.slug}}})).docs[0]
  if (!course) {
    course = await withSeedCoursePublication(req, () => payload.create({collection: 'courses', req,
      overrideAccess: true, data: chronicDehydrationCourseData}))
    result.courses++
  }
  for (const unit of plan.units) {
    // Lessons have no slug field: position within this course is their identity.
    const existing = await payload.find({collection: 'lessons', req, overrideAccess: true, depth: 0, limit: 1,
      where: {and: [{course: {equals: course.id}}, {position: {equals: unit.position}}]}})
    if (!existing.totalDocs) {
      await payload.create({collection: 'lessons', req, overrideAccess: true, data: {
        course: course.id, title: unit.title, position: unit.position, state: 'published',
        youtubeUrl: unit.youtubeUrl, body: unit.body as RequiredDataFromCollectionSlug<'lessons'>['body'],
      }})
      result.lessons++
    }
  }
  const user = (await payload.find({collection: 'users', req, overrideAccess: true, depth: 0, limit: 1,
    where: {email: {equals: email}}})).docs[0]
  if (user) {
    const enrollment = (await payload.find({collection: 'enrollments', req, overrideAccess: true, depth: 0, limit: 1,
      where: {and: [{course: {equals: course.id}}, {user: {equals: user.id}}]}})).docs[0]
    if (enrollment) {
      // Unique (course,user) also covers revoked rows. Preserve revocation;
      // insert-only authorization cannot reactivate it or add a duplicate.
      result.enrollment = enrollment.revokedAt ? 'revoked-preserved' : 'already-active'
    } else {
      await payload.create({collection: 'enrollments', req, overrideAccess: true,
        data: {course: course.id, user: user.id}})
      result.enrollments++
      result.enrollment = 'inserted'
    }
  }
  return result
}

export async function seedChronicDehydration(payload: Payload) {
  const transactionID = await payload.db.beginTransaction()
  if (transactionID === null) throw new Error('Course seed requires a transaction')
  try {
    const req = await createLocalReq({req: {transactionID}}, payload)
    // Serialize this seed across overlapping Render deploys. The lock and all
    // creates share a transaction; readers cannot observe an incomplete course.
    const adapter = payload.db as unknown as import('@payloadcms/db-postgres').PostgresAdapter
    await adapter.sessions[transactionID].db.execute(sql`SELECT pg_advisory_xact_lock(734843, 43)`)
    const result = await insertChronicDehydration(payload, req)
    await payload.db.commitTransaction(transactionID)
    return result
  } catch (error) {
    await payload.db.rollbackTransaction(transactionID)
    throw error
  }
}
