import type { CollectionConfig, Field } from 'payload'
import { defaultQuestions, validQuestions } from './domain'

const deny = () => false
export const SurveyResponses: CollectionConfig = {
  slug: 'survey-responses',
  admin: {hidden: true},
  access: {create: deny, read: deny, update: deny, delete: deny},
  indexes: [{fields: ['user', 'course', 'stage'], unique: true}],
  fields: [
    {name: 'user', type: 'relationship', relationTo: 'users', required: true},
    {name: 'course', type: 'relationship', relationTo: 'courses', required: true, index: true},
    {name: 'stage', type: 'select', options: ['before', 'after'], required: true},
    {name: 'questions', type: 'json', required: true},
    {name: 'answers', type: 'json'},
  ],
}

export const surveyCourseFields: Field[] = [
  {name: 'surveyEnabled', type: 'checkbox', label: 'הפעלת סקר בקורס', defaultValue: false,
    admin: {description: 'הפעלת הסקר בקורס עם לומדים רשומים תציג גם להם את סקר הפתיחה לפני הגישה הבאה לשיעורים, אפילו אם כבר התחילו את הקורס.'}},
  {name: 'surveyRequired', type: 'checkbox', label: 'חובה לפני תחילת הקורס', defaultValue: true},
  {name: 'surveyAfterOpensAt', type: 'date', label: 'פתיחת סקר הסיום לכל הלומדים', admin: {date: {pickerAppearance: 'dayAndTime'},
    description: 'אופציונלי. מהמועד הזה סקר הסיום פתוח לכל לומד רשום, גם בלי להשלים את הקורס. השלמת הקורס ממשיכה לפתוח אותו כרגיל.'}},
  {name: 'surveyQuestions', type: 'json', label: 'שאלות הסקר', defaultValue: defaultQuestions,
    admin: {components: {Field: './app/(payload)/admin/_components/course-survey#SurveyQuestionsField'}},
    validate: (value: unknown) => validQuestions(value) || 'יש להגדיר 1–20 שאלות, כולל לפחות שאלת דירוג אחת עם תוויות לשני קצות הסולם.'},
  {name: 'surveyReport', type: 'ui',
    admin: {components: {Field: './app/(payload)/admin/_components/course-survey#CourseSurveyReport'}}},
]
