import type { CollectionConfig, Field } from 'payload'
import { defaultQuestions, validQuestions, validQuestionsOrEmpty } from './domain'

const deny = () => false
export const SurveyResponses: CollectionConfig = {
  slug: 'survey-responses', labels: {singular:"Survey response", plural:"Survey responses"},
  admin: {hidden: true},
  access: {create: deny, read: deny, update: deny, delete: deny},
  indexes: [{fields: ['user', 'assignment'], unique: true}],
  fields: [
    {name: 'user', label: "User", type: 'relationship', relationTo: 'users', required: true},
    {name: 'course', label: "Course", type: 'relationship', relationTo: 'courses', index: true},
    {name: 'stage', label: "Stage", type: 'select', options: [{value:'before',label:"Opening"}, {value:'after',label:"Closing"}, {value:'custom',label:"Custom"}], required: true},
    {name: 'assignment', label: "Assignment", type: 'relationship', relationTo: 'survey-assignments'},
    {name: 'revision', label: "Revision", type: 'relationship', relationTo: 'survey-revisions'},
    {name: 'definitionHash', label: "Definition hash", type: 'text'},
    {name: 'submittedAt', label: "Submitted at", type: 'date'},
    {name: 'status', label: "Status", type: 'text'},
    {name: 'contextSnapshot', label: "Context snapshot", type: 'json'},
    {name: 'legacyCourseStage', label: "Legacy course stage", type: 'checkbox', required: true, defaultValue: false, admin: {hidden: true}},
    {name: 'questions', label: "Questions", type: 'json', required: true},
    {name: 'answers', label: "Answers", type: 'json'},
    // Server-only provenance: preview answers never freeze or enter baseline reports.
    {name: 'preview', label: "Preview", type: 'checkbox', required: true, defaultValue: false},
  ],
}

const questionsValidate = (value: unknown) => validQuestions(value)
  || 'Define 1–20 questions, including at least one rating question with labels for both ends of the scale.'
const afterQuestionsValidate = (value: unknown) => validQuestionsOrEmpty(value)
  || 'If provided, closing questions must include 1–20 questions and at least one rating question.'

export const surveyCourseFields: Field[] = [
  {name: 'surveyEnabled', type: 'checkbox', label: 'Opening survey enabled', defaultValue: false,
    admin: {description: 'When enabled, enrolled learners see the opening survey immediately. It blocks lessons until submitted or skipped, if allowed. Draft surveys are hidden.'}},
  {name: 'surveyClosingEnabled', type: 'checkbox', label: 'Closing survey enabled', defaultValue: false,
    admin: {description: 'When enabled, enrolled learners see the closing survey after completing or skipping the opening survey, if enabled. Draft surveys are hidden. Lesson completion does not open it.'}},
  {name: 'surveyRequired', type: 'checkbox', label: 'Required before starting the course', defaultValue: true,
    admin: {description: 'When checked, the whole opening survey cannot be skipped. Required questions are configured independently.'}},
  // Retained legacy provenance; runtime intentionally ignores this date.
  {name: 'surveyAfterOpensAt', type: 'date', label: 'Closing survey opens at',
    admin: {hidden: true, readOnly: true, date: {pickerAppearance: 'dayAndTime'}}},
  {name: 'surveyBeforeTitle', type: 'text', label: 'Opening survey title', maxLength: 120},
  {name: 'surveyBeforeIntro', type: 'textarea', label: 'Opening survey introduction', maxLength: 2000},
  {name: 'surveyBeforeThanks', type: 'textarea', label: 'Opening survey thank-you message', maxLength: 2000},
  {name: 'surveyBeforeSubmitLabel', type: 'text', label: 'Opening survey submit button label', maxLength: 60},
  {name: 'surveyQuestions', type: 'json', label: 'Opening survey questions', defaultValue: defaultQuestions,
    admin: {components: {Field: './app/(payload)/admin/_components/course-survey#SurveyQuestionsField'},
      description: 'Opening survey questions. Matching rating questions or keys in the closing survey support comparison across stages.'},
    validate: questionsValidate},
  {name: 'surveyAfterTitle', type: 'text', label: 'Closing survey title', maxLength: 120},
  {name: 'surveyAfterIntro', type: 'textarea', label: 'Closing survey introduction', maxLength: 2000},
  {name: 'surveyAfterThanks', type: 'textarea', label: 'Closing survey thank-you message', maxLength: 2000},
  {name: 'surveyAfterSubmitLabel', type: 'text', label: 'Closing survey submit button label', maxLength: 60},
  {name: 'surveyQuestionsAfter', type: 'json', label: 'Closing survey questions',
    admin: {components: {Field: './app/(payload)/admin/_components/course-survey#SurveyQuestionsField'},
      description: 'Optional. When empty, the closing survey reuses opening questions. The nine shared rating questions are matched by wording or key.'},
    validate: afterQuestionsValidate},
  {name: 'surveyReport', label: "Survey report", type: 'ui',
    admin: {components: {Field: './app/(payload)/admin/_components/course-survey#CourseSurveyReport'}}},
]
