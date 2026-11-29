// Usage: npx payload run emails/seed-masa-cycle2.ts
// Creates missing cycle-2 course emails as drafts. Never changes or approves existing rows.
import { getPayload } from 'payload'
import config from '../payload.config'
import { masaCourseSlug, masaCycle2Emails } from './masa-cycle2'

const payload = await getPayload({config})
const {docs: [course]} = await payload.find({collection: 'courses', where: {slug: {equals: masaCourseSlug}}, limit: 1, depth: 0, overrideAccess: true})
if (!course) throw new Error(`Course ${masaCourseSlug} not found`)
let created = 0
for (const email of masaCycle2Emails) {
  const existing = await payload.count({collection: 'course-emails', overrideAccess: true,
    where: {and: [{course: {equals: course.id}}, {key: {equals: email.key}}]}})
  if (existing.totalDocs) continue
  await payload.create({collection: 'course-emails', overrideAccess: true, data: {
    course: course.id, key: email.key, title: email.title, status: 'draft', trigger: email.trigger,
    sendAt: email.sendAt?.toISOString(), sendUntil: email.sendUntil?.toISOString(),
    subject: email.subject, body: email.body, ctaLabel: email.ctaLabel, ctaUrl: email.ctaUrl,
  }})
  created++
}
console.log(JSON.stringify({event: 'course_emails_seeded', course: course.id, created, total: masaCycle2Emails.length}))
process.exit(0)
