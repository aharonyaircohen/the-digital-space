import type { CollectionConfig, Field } from 'payload'
import { defaultQuestions, validQuestions, validQuestionsOrEmpty } from './domain'

const deny = () => false
export const SurveyResponses: CollectionConfig = {
  slug: 'survey-responses',
  admin: {hidden: true},
  access: {create: deny, read: deny, update: deny, delete: deny},
  indexes: [{fields: ['user', 'assignment'], unique: true}],
  fields: [
    {name: 'user', type: 'relationship', relationTo: 'users', required: true},
    {name: 'course', type: 'relationship', relationTo: 'courses', index: true},
    {name: 'stage', type: 'select', options: ['before', 'after', 'custom'], required: true},
    {name: 'assignment', type: 'relationship', relationTo: 'survey-assignments'},
    {name: 'revision', type: 'relationship', relationTo: 'survey-revisions'},
    {name: 'definitionHash', type: 'text'},
    {name: 'submittedAt', type: 'date'},
    {name: 'status', type: 'text'},
    {name: 'contextSnapshot', type: 'json'},
    {name: 'legacyCourseStage', type: 'checkbox', required: true, defaultValue: false, admin: {hidden: true}},
    {name: 'questions', type: 'json', required: true},
    {name: 'answers', type: 'json'},
    // Server-only provenance: preview answers never freeze or enter baseline reports.
    {name: 'preview', type: 'checkbox', required: true, defaultValue: false},
  ],
}

const questionsValidate = (value: unknown) => validQuestions(value)
  || 'יש להגדיר 1–20 שאלות, כולל לפחות שאלת דירוג אחת עם תוויות לשני קצות הסולם.'
const afterQuestionsValidate = (value: unknown) => validQuestionsOrEmpty(value)
  || 'שאלות הסיום, אם הוזנו, צריכות להיות 1–20 שאלות, כולל לפחות שאלת דירוג אחת.'

export const surveyCourseFields: Field[] = [
  {name: 'surveyEnabled', type: 'checkbox', label: 'סקר פתיחה: פעיל / טיוטה', defaultValue: false,
    admin: {description: 'כשפעיל, לומדים רשומים רואים את סקר הפתיחה מיד, והוא חוסם את השיעורים עד לשליחה או לדילוג (אם מותר). כשטיוטה, הוא לא מוצג לאף אחד.'}},
  {name: 'surveyClosingEnabled', type: 'checkbox', label: 'סקר סיום: פעיל / טיוטה', defaultValue: false,
    admin: {description: 'כשפעיל, לומדים רשומים רואים את סקר הסיום מיד (אחרי שסקר הפתיחה הושלם או דולג, אם סקר הפתיחה גם פעיל). כשטיוטה, אף אחד לא רואה אותו. השלמת שיעורים לא פותחת אותו.'}},
  {name: 'surveyRequired', type: 'checkbox', label: 'חובה לפני תחילת הקורס', defaultValue: true,
    admin: {description: 'אם מסומן, אי אפשר לדלג על כל סקר הפתיחה. חובה ברמת שאלה נקבעת בכל שאלה בנפרד.'}},
  // Retained legacy provenance; runtime intentionally ignores this date.
  {name: 'surveyAfterOpensAt', type: 'date', label: 'פתיחת סקר הסיום לכל הלומדים',
    admin: {hidden: true, readOnly: true, date: {pickerAppearance: 'dayAndTime'}}},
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
