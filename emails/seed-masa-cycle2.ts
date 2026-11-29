// Usage: npx payload run emails/seed-masa-cycle2.ts
// Creates missing cycle-2 course emails as drafts and sets the course's after-survey opening date if it
// is empty. Never changes or approves existing emails and never enables the survey itself.
import { getPayload } from 'payload'
import config from '../payload.config'
import { senderSettings } from './config'
import { masaCourseSlug, masaCycle2Emails, masaSurveyAfterOpensAt } from './masa-cycle2'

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
let surveyDateSet = false
if (!course.surveyAfterOpensAt) {
  await payload.update({collection: 'courses', id: course.id, overrideAccess: true, data: {surveyAfterOpensAt: masaSurveyAfterOpensAt.toISOString()}})
  surveyDateSet = true
}
const sender = senderSettings()
console.log(JSON.stringify({event: 'course_emails_seeded', course: course.id, created, total: masaCycle2Emails.length, surveyDateSet,
  sender: `${sender.from.name} <${sender.from.email}>`, replyTo: sender.replyTo ?? 'none', warnings: sender.warnings, remindersBlockedUntilZoomLink: true}))
process.exit(0)
