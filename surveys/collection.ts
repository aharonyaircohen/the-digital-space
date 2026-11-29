import type { CollectionConfig, Field } from 'payload'
import { defaultQuestions, validQuestions, validQuestionsOrEmpty } from './domain'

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

const questionsValidate = (value: unknown) => validQuestions(value)
  || 'יש להגדיר 1–20 שאלות, כולל לפחות שאלת דירוג אחת עם תוויות לשני קצות הסולם.'
const afterQuestionsValidate = (value: unknown) => validQuestionsOrEmpty(value)
  || 'שאלות הסיום, אם הוזנו, צריכות להיות 1–20 שאלות, כולל לפחות שאלת דירוג אחת.'

export const surveyCourseFields: Field[] = [
  {name: 'surveyEnabled', type: 'checkbox', label: 'הפעלת סקר בקורס', defaultValue: false,
    admin: {description: 'הפעלת הסקר בקורס עם לומדים רשומים תציג גם להם את סקר הפתיחה לפני הגישה הבאה לשיעורים, אפילו אם כבר התחילו את הקורס.'}},
  {name: 'surveyRequired', type: 'checkbox', label: 'חובה לפני תחילת הקורס', defaultValue: true,
    admin: {description: 'אם מסומן, אי אפשר לדלג על כל סקר הפתיחה. חובה ברמת שאלה נקבעת בכל שאלה בנפרד.'}},
  {name: 'surveyAfterOpensAt', type: 'date', label: 'פתיחת סקר הסיום לכל הלומדים', admin: {date: {pickerAppearance: 'dayAndTime'},
    description: 'אופציונלי. מהמועד הזה סקר הסיום פתוח לכל לומד רשום, גם בלי להשלים את הקורס. השלמת הקורס ממשיכה לפתוח אותו כרגיל.'}},
  {name: 'surveyBeforeTitle', type: 'text', label: 'כותרת סקר הפתיחה', maxLength: 120},
  {name: 'surveyBeforeIntro', type: 'textarea', label: 'טקסט פתיחה (סקר פתיחה)', maxLength: 2000},
  {name: 'surveyBeforeThanks', type: 'textarea', label: 'הודעת תודה (סקר פתיחה)', maxLength: 2000},
  {name: 'surveyBeforeSubmitLabel', type: 'text', label: 'כיתוב כפתור השליחה (סקר פתיחה)', maxLength: 60},
  {name: 'surveyQuestions', type: 'json', label: 'שאלות סקר הפתיחה', defaultValue: defaultQuestions,
    admin: {components: {Field: './app/(payload)/admin/_components/course-survey#SurveyQuestionsField'},
      description: 'שאלות סקר הפתיחה. שאלות דירוג זהות (או עם אותו מפתח) בסקר הסיום יושוו לפני ואחרי.'},
    validate: questionsValidate},
  {name: 'surveyAfterTitle', type: 'text', label: 'כותרת סקר הסיום', maxLength: 120},
  {name: 'surveyAfterIntro', type: 'textarea', label: 'טקסט פתיחה (סקר סיום)', maxLength: 2000},
  {name: 'surveyAfterThanks', type: 'textarea', label: 'הודעת תודה (סקר סיום)', maxLength: 2000},
  {name: 'surveyAfterSubmitLabel', type: 'text', label: 'כיתוב כפתור השליחה (סקר סיום)', maxLength: 60},
  {name: 'surveyQuestionsAfter', type: 'json', label: 'שאלות סקר הסיום',
    admin: {components: {Field: './app/(payload)/admin/_components/course-survey#SurveyQuestionsField'},
      description: 'אופציונלי. אם ריק, סקר הסיום משתמש בשאלות הפתיחה. תשע שאלות הדירוג המשותפות מזווגות לפי נוסח או מפתח.'},
    validate: afterQuestionsValidate},
  {name: 'surveyReport', type: 'ui',
    admin: {components: {Field: './app/(payload)/admin/_components/course-survey#CourseSurveyReport'}}},
]
