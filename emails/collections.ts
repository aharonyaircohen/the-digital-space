import { APIError, type Access, type CollectionConfig } from 'payload'
import { contentProblems } from './render.ts'
import { testSendDisplayStatus, type TestSendStoredStatus } from './test-send.ts'

type AdminUser = {role?: string; disabled?: boolean} | null
const admin: Access = ({req}) => (req.user as AdminUser)?.role === 'admin' && !(req.user as AdminUser)?.disabled
const deny = () => false
const dateTime = {date: {pickerAppearance: 'dayAndTime' as const}}

export const CourseEmails: CollectionConfig = {
  slug: 'course-emails',
  labels: {singular: 'מייל קורס', plural: 'מיילי קורס'},
  defaultSort: 'sendAt',
  admin: {
    useAsTitle: 'title',
    defaultColumns: ['title', 'course', 'trigger', 'sendAt', 'status'],
    description: 'מיילים שהפורטל שולח ללומדים. רק מייל במצב «מאושר» נשלח, ורק כשהשליחה מופעלת בשרת. כל לומד מקבל כל מייל פעם אחת לכל היותר.',
  },
  access: {read: admin, create: admin, update: admin, delete: admin},
  indexes: [{fields: ['course', 'key'], unique: true}],
  hooks: {
    beforeValidate: [({data, originalDoc}) => {
      if (!data) return data
      const merged = {...originalDoc, ...data}
      if (merged.trigger === 'scheduled' && !merged.sendAt) throw new APIError('למייל מתוזמן צריך מועד שליחה.', 400, null, true)
      if (merged.sendAt && merged.sendUntil && new Date(merged.sendUntil) <= new Date(merged.sendAt)) {
        throw new APIError('סוף חלון השליחה צריך להיות אחרי מועד השליחה.', 400, null, true)
      }
      if (merged.status === 'approved') {
        const problems = contentProblems({subject: merged.subject ?? '', body: merged.body ?? '', ctaLabel: merged.ctaLabel, ctaUrl: merged.ctaUrl})
        if (problems.length) throw new APIError('אי אפשר לאשר את המייל: ' + problems.join(' '), 400, null, true)
      }
      return data
    }],
  },
  fields: [
    {name: 'course', type: 'relationship', relationTo: 'courses', label: 'קורס', required: true, index: true},
    {name: 'key', type: 'text', label: 'מזהה', required: true, maxLength: 60, admin: {description: 'מזהה קבוע וייחודי בקורס, למשל day-1.'}},
    {name: 'title', type: 'text', label: 'שם פנימי', required: true},
    {name: 'status', type: 'select', label: 'מצב', required: true, defaultValue: 'draft', index: true, options: [
      {value: 'draft', label: 'טיוטה'}, {value: 'approved', label: 'מאושר לשליחה'}, {value: 'paused', label: 'מושהה'},
    ]},
    {name: 'trigger', type: 'select', label: 'מתי נשלח', required: true, defaultValue: 'scheduled', options: [
      {value: 'enrollment', label: 'מיד אחרי הרשמה'}, {value: 'scheduled', label: 'במועד קבוע'},
    ]},
    {name: 'sendAt', type: 'date', label: 'מועד שליחה', index: true, admin: {...dateTime, description: 'למייל מתוזמן. מי שנרשם אחרי המועד מקבל את המייל עד סוף חלון השליחה.'}},
    {name: 'sendUntil', type: 'date', label: 'סוף חלון השליחה', admin: {...dateTime, description: 'ריק: 12 שעות אחרי מועד השליחה. במייל הרשמה, ריק: ללא הגבלה.'}},
    {name: 'notBefore', type: 'date', label: 'רק להרשמות מ־', admin: {...dateTime, description: 'במייל הרשמה: הרשמות לפני המועד הזה לא יקבלו אותו.'}},
    {name: 'subject', type: 'text', label: 'נושא', required: true, maxLength: 200},
    {name: 'body', type: 'textarea', label: 'תוכן', required: true, admin: {rows: 12,
      description: 'טקסט רגיל. שורה ריקה מפרידה פסקאות. שדות: {{firstName}}, {{courseTitle}}, {{courseUrl}}, {{unsubscribeUrl}}. סימון [[...]] מסמן פרט חסר וחוסם אישור.'}},
    {name: 'ctaLabel', type: 'text', label: 'טקסט הכפתור', maxLength: 60},
    {name: 'ctaUrl', type: 'text', label: 'קישור הכפתור', maxLength: 500, admin: {description: 'למשל {{courseUrl}}.'}},
    {name: 'requiresLesson', type: 'relationship', relationTo: 'lessons', label: 'שיעור ההקלטה שאליו מחכה המייל', admin: {description: 'המייל היומי מחכה להקלטת שיעור זה. השאירו ריק רק אם אינו רלוונטי – במצב זה המייל יוחזק.'}, index: false},
    {name: 'preview', type: 'ui', admin: {components: {Field: './app/(payload)/admin/_components/email-preview-field#EmailPreviewField'}}},
  ],
}

export const EmailSends: CollectionConfig = {
  slug: 'email-sends',
  labels: {singular: 'שליחת מייל', plural: 'יומן שליחת מיילים'},
  defaultSort: '-createdAt',
  admin: {defaultColumns: ['courseEmail', 'user', 'status', 'attempts', 'sentAt', 'lastError'],
    description: 'רשומה אחת לכל לומד ומייל. «לא ידוע» פירושו שייתכן שהמייל נשלח (פסק זמן, ניתוק או שגיאת שרת אצל הספק). המערכת לא שולחת אותו שוב: בודקים ביומן של Brevo ומסמנים «נשלח» או «שליחה מחדש».'},
  access: {read: admin, create: deny, update: deny, delete: deny},
  indexes: [{fields: ['courseEmail', 'user'], unique: true}],
  fields: [
    {name: 'courseEmail', type: 'relationship', relationTo: 'course-emails', label: 'מייל', required: true, index: true},
    {name: 'user', type: 'relationship', relationTo: 'users', label: 'לומד', required: true, index: true},
    {name: 'course', type: 'relationship', relationTo: 'courses', label: 'קורס', required: true, index: true},
    {name: 'status', type: 'select', label: 'מצב', required: true, defaultValue: 'sending', index: true, options: [
      {value: 'sending', label: 'בשליחה'}, {value: 'sent', label: 'נשלח'}, {value: 'failed', label: 'נכשל, ינוסה שוב'}, {value: 'dead', label: 'נכשל סופית'},
      {value: 'unknown', label: 'לא ידוע, דורש בדיקה'}, {value: 'expired', label: 'חלון השליחה נסגר'}, {value: 'skipped', label: 'דולג (חסום)'},
    ]},
    {name: 'attempts', type: 'number', label: 'ניסיונות', required: true, defaultValue: 0, min: 0},
    {name: 'nextAttemptAt', type: 'date', label: 'ניסיון הבא'},
    {name: 'sentAt', type: 'date', label: 'נשלח ב־'},
    {name: 'deliveryStatus', type: 'select', label: 'מצב מסירה', admin: {readOnly: true}, options: [
      {value: 'delivered', label: 'נמסר'}, {value: 'soft_bounce', label: 'החזרה זמנית'}, {value: 'blocked', label: 'נחסם'},
      {value: 'hard_bounce', label: 'החזרה קבועה'}, {value: 'invalid_email', label: 'כתובת לא תקינה'},
      {value: 'spam', label: 'תלונת ספאם'}, {value: 'unsubscribed', label: 'הסרה מרשימה'},
    ]},
    {name: 'deliveryEventAt', type: 'date', label: 'מועד אירוע מסירה', admin: {readOnly: true, ...dateTime}},
    {name: 'providerMessageId', type: 'text', label: 'מזהה אצל הספק'},
    {name: 'lastError', type: 'text', label: 'שגיאה אחרונה'},
    {name: 'idempotencyKey', type: 'text', label: 'מפתח מניעת כפילות', admin: {readOnly: true}},
    {name: 'firstAttemptedAt', type: 'date', label: 'ניסיון ראשון', admin: {readOnly: true, ...dateTime}},
    {name: 'dedupeUntil', type: 'date', label: 'שליחה חוזרת ללא אישור עד', admin: {readOnly: true, ...dateTime,
      description: 'שליחה חוזרת שלא אושרה חייבת לצאת עד המועד הזה, כל עוד Brevo עוד מונע כפילות. אחרת היא חוזרת למצב «לא ידוע».'}},
    {name: 'resolvedBy', type: 'relationship', relationTo: 'users', label: 'טופל על ידי', admin: {readOnly: true}},
    {name: 'resolvedAt', type: 'date', label: 'טופל ב־', admin: {readOnly: true, ...dateTime}},
    {name: 'deliveryUncertain', type: 'checkbox', label: 'ייתכן שהמשלוח המקורי נמסר', defaultValue: false, required: true, admin: {readOnly: true,
      description: 'מסומן מרגע שהמשלוח היה «לא ידוע», גם אם ניסיון חוזר נכשל אחר כך. שליחה מחדש אחרי חלון מניעת הכפילות דורשת אישור שלא נמסר.'}},
    {name: 'resendConfirmedNotDelivered', type: 'checkbox', label: 'אושר שלא נמסר (נבדק ביומן Brevo)', defaultValue: false, admin: {readOnly: true}},
    {name: 'resolve', type: 'ui', admin: {components: {Field: './app/(payload)/admin/_components/email-send-resolve#EmailSendResolve'}}},
  ],
}

export const EmailTestSends: CollectionConfig = {
  slug: 'email-test-sends',
  labels: {singular: 'שליחת ניסיון', plural: 'יומן שליחות ניסיון'},
  defaultSort: '-createdAt',
  forceSelect: {status: true, createdAt: true},
  admin: {
    hidden: true,
    useAsTitle: 'recipient',
    defaultColumns: ['courseEmail', 'admin', 'recipient', 'displayStatus', 'createdAt'],
    description: 'יומן שליחות ניסיון מתצוגת המייל. אינו חלק מיומן השליחה ללומדים.',
  },
  access: {read: admin, create: deny, update: deny, delete: deny},
  fields: [
    {name: 'courseEmail', type: 'relationship', relationTo: 'course-emails', label: 'תבנית', index: true},
    {name: 'admin', type: 'relationship', relationTo: 'users', label: 'מנהל', index: true},
    {name: 'recipient', type: 'email', label: 'נמען', required: true},
    {name: 'status', type: 'select', label: 'מצב', required: true, defaultValue: 'pending', index: true,
      admin: {description: 'מצב השליחה השמור במסד הנתונים. אפשר לסנן לפי הערכים השמורים בלבד.', disableListColumn: true},
      options: [
        {value: 'pending', label: 'בשליחה'}, {value: 'sent', label: 'נשלח'}, {value: 'failed', label: 'נכשל'},
        {value: 'unknown', label: 'לא ידוע'},
      ]},
    {name: 'displayStatus', type: 'select', label: 'מצב', virtual: true,
      admin: {readOnly: true, disableListFilter: true},
      options: [
        {value: 'pending', label: 'בשליחה'}, {value: 'sent', label: 'נשלח'}, {value: 'failed', label: 'נכשל'},
        {value: 'unknown', label: 'לא ידוע'}, {value: 'unresolved', label: 'לא הוכרע'},
      ],
      hooks: {afterRead: [({data, siblingData}) => testSendDisplayStatus(
        (siblingData?.status ?? data?.status) as TestSendStoredStatus,
        (siblingData?.createdAt ?? data?.createdAt) as string | Date,
      )]},
    },
    {name: 'providerMessageId', type: 'text', label: 'מזהה אצל הספק', admin: {readOnly: true}},
  ],
}

