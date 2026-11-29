// Usage: npx payload run surveys/seed-masa-cycle2.ts
// Writes cycle-2 opening and closing survey copy for masa-banishima as admin fields.
// Never enables the survey, never changes a locked question set, and is not for production use
// until that is explicitly approved.
import { getPayload } from 'payload'
import config from '../payload.config'
import {
  masaClosingEnvelope, masaClosingQuestions, masaCourseSlug, masaOpeningEnvelope, masaOpeningQuestions,
  masaSurveyAfterOpensAt, surveyDisplayName,
} from './masa-cycle2'
import { validQuestions } from './domain'

if (!validQuestions(masaOpeningQuestions) || !validQuestions(masaClosingQuestions)) {
  throw new Error('Cycle-2 survey questions are invalid')
}

const payload = await getPayload({config})
const {docs: [course]} = await payload.find({collection: 'courses', where: {slug: {equals: masaCourseSlug}}, limit: 1, depth: 0, overrideAccess: true})
if (!course) throw new Error(`Course ${masaCourseSlug} not found`)

const {docs: answered} = await payload.find({collection: 'survey-responses', overrideAccess: true, limit: 1, depth: 0,
  where: {and: [{course: {equals: course.id}}, {answers: {exists: true}}]}})
if (answered.length) {
  console.log(JSON.stringify({event: 'course_survey_seed_skipped', course: course.id, reason: 'locked_after_responses'}))
  process.exit(0)
}

const data = {
  surveyRequired: false,
  surveyQuestions: masaOpeningQuestions,
  surveyQuestionsAfter: masaClosingQuestions,
  surveyBeforeTitle: masaOpeningEnvelope.title,
  surveyBeforeIntro: masaOpeningEnvelope.intro,
  surveyBeforeThanks: masaOpeningEnvelope.thanks,
  surveyBeforeSubmitLabel: masaOpeningEnvelope.submitLabel,
  surveyAfterTitle: masaClosingEnvelope.title,
  surveyAfterIntro: masaClosingEnvelope.intro,
  surveyAfterThanks: masaClosingEnvelope.thanks,
  surveyAfterSubmitLabel: masaClosingEnvelope.submitLabel,
  ...(!course.surveyAfterOpensAt ? {surveyAfterOpensAt: masaSurveyAfterOpensAt.toISOString()} : {}),
}
await payload.update({collection: 'courses', id: course.id, overrideAccess: true, data})
console.log(JSON.stringify({event: 'course_survey_seeded', course: course.id, slug: masaCourseSlug, displayName: surveyDisplayName,
  enabled: course.surveyEnabled === true, openingQuestions: masaOpeningQuestions.length, closingQuestions: masaClosingQuestions.length,
  surveyRequired: false, surveyNotEnabled: true}))
process.exit(0)
