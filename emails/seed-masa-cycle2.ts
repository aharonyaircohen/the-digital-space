// Usage: npx payload run emails/seed-masa-cycle2.ts
// Creates missing cycle-2 course emails as drafts. Updates copy and timing on existing drafts only.
// Never changes approved emails, never approves anything, and never enables the survey itself.
import { getPayload } from 'payload'
import config from '../payload.config'
import { senderSettings } from './config'
import { masaCourseSlug, masaCycle2Emails, masaSurveyAfterOpensAt } from './masa-cycle2'

const payload = await getPayload({config})
const {docs: [course]} = await payload.find({collection: 'courses', where: {slug: {equals: masaCourseSlug}}, limit: 1, depth: 0, overrideAccess: true})
if (!course) throw new Error(`Course ${masaCourseSlug} not found`)
let created = 0
let updated = 0
for (const email of masaCycle2Emails) {
  const {docs: [existing]} = await payload.find({collection: 'course-emails', overrideAccess: true, limit: 1, depth: 0,
    where: {and: [{course: {equals: course.id}}, {key: {equals: email.key}}]}})
  const data = {
    title: email.title, trigger: email.trigger,
    sendAt: email.sendAt?.toISOString() ?? null, sendUntil: email.sendUntil?.toISOString() ?? null,
    subject: email.subject, body: email.body, ctaLabel: email.ctaLabel ?? null, ctaUrl: email.ctaUrl ?? null,
  }
  if (!existing) {
    await payload.create({collection: 'course-emails', overrideAccess: true, data: {
      course: course.id, key: email.key, status: 'draft', ...data,
    }})
    created++
    continue
  }
  if (existing.status !== 'draft') continue
  await payload.update({collection: 'course-emails', id: existing.id, overrideAccess: true, data})
  updated++
}
let surveyDateSet = false
if (!course.surveyAfterOpensAt) {
  await payload.update({collection: 'courses', id: course.id, overrideAccess: true, data: {surveyAfterOpensAt: masaSurveyAfterOpensAt.toISOString()}})
  surveyDateSet = true
}
const sender = senderSettings()
console.log(JSON.stringify({event: 'course_emails_seeded', course: course.id, created, updated, total: masaCycle2Emails.length, surveyDateSet,
  sender: `${sender.from.name} <${sender.from.email}>`, replyTo: sender.replyTo ?? 'none'}))
process.exit(0)
