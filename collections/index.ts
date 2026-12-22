import {legacyRegistrationAccess} from '../waitlist/access'
import {offeringFields} from '../offering/model'
import {requireSurveyWritesOpen} from '../staging/survey-operations.mjs'
import {surveyPlacementField} from '../surveys/model'
import {enabledAdmin} from '../cms/admin.ts'
import {protectContent} from '../cms/lifecycle.ts'
import { catalogFields } from '../site/collections'
import { growCourseFields } from '../grow/collection'
import { surveyCourseFields } from '../surveys/collection'
import { lockSurveyEdits, readableLessonCourses } from '../surveys/postgres'
import type { Access, CollectionConfig, PayloadRequest } from 'payload'
import { APIError, ValidationError } from 'payload'
import { randomBytes } from 'node:crypto'
import { googleBindingEndpoints, restrictProductionRecovery, nativePasswordLoginAllowed, passwordLoginAllowed } from '../auth/user-access'
import { googleLearnerStrategy } from '../auth/google-store'
import { hasReadyLesson, needsPublicationCheck } from './course-readiness'
import { lessonValidationErrors } from './lesson-validation.mjs'
import { courseContent, databaseNow, learnerViewer, lessonContent, visibilitySql, visibilityWhere } from '../content/visibility'
import { youtubeVideoId } from './youtube-url'
import { appEnvironment, isRenderStaging, mediaDirectory } from '../staging/environment'
import { firstAdminCapability } from '../auth/first-admin'
import { consentTimestamp, externalIdKeys, normalizeStudentEmail, studentSources, type StudentSource } from '../students/enroll'
import { assertTestLoginEligible, testLoginContext } from '../auth/test-login-guard'

const admin = ({req}: {req: PayloadRequest}) => isAdmin(req)
const isAdmin = enabledAdmin

async function readableCourses(req: PayloadRequest): Promise<(string | number)[]> {
  if (!req.user) return []
  const rows = await req.payload.find({
    collection: 'enrollments', depth: 0, pagination: false, overrideAccess: true,
    where: { and: [{user:{equals:req.user.id}},{revokedAt:{exists:false}}] }, select: { course: true },
  })
  return rows.docs
    .map(({course}) => typeof course === 'object' && course !== null ? (course as {id?: string | number}).id : course)
    .filter((id): id is string | number => typeof id === 'number' || typeof id === 'string')
}

const courseRead: Access = async ({req}) => {
  if (isAdmin(req)) return true
  if (req.user?.role !== 'learner' || req.user.disabled) return false
  const ids = await readableCourses(req)
  if (!ids.length) return false
  const viewer = await learnerViewer(req.payload.db.pool, req.user.id)
  return { and: [{id: {in: ids}}, visibilityWhere(courseContent, new Date(), viewer)] }
}

const courseChildRead: Access = async ({req}) => {
  if (isAdmin(req)) return true
  if (req.user?.role !== 'learner' || req.user.disabled) return false
  const ids = await readableLessonCourses(req.payload.db.pool, req.user.id)
  return ids.length ? {course: {in: ids}} : false
}

const mediaRead: Access = async ({req}) => {
  if (isAdmin(req)) return true
  if (req.user?.role !== 'learner' || req.user.disabled) return false
  const courseIds = await readableLessonCourses(req.payload.db.pool, req.user.id)
  if (!courseIds.length) return false
  const viewer = await learnerViewer(req.payload.db.pool, req.user.id)
  const parameters = [courseIds]
  const {rows} = await req.payload.db.pool.query<{id: number | string}>(`
    SELECT DISTINCT l.attachment_id AS id
      FROM lessons l
      WHERE l.course_id = ANY($1::int[])
        AND l.attachment_id IS NOT NULL
        AND ${visibilitySql(lessonContent, {alias: 'l', clock: 'now()', parameters}, viewer)}
  `, parameters)
  const ids = rows.map(row => row.id).filter((id): id is number | string => id !== null && id !== undefined)
  // An enrolled learner with no released attachments should get an empty list, not 403.
  return {and: [{id: {in: ids.length ? ids : [0]}}, {archivedAt: {exists: false}}, {unlisted: {not_equals: true}}]} as import('payload').Where
}

export const Users: CollectionConfig = {
  slug: 'users',
  labels: {singular: 'משתמש', plural: 'משתמשים'},
  auth: {
    strategies: [googleLearnerStrategy],
    ...(appEnvironment() !== 'local' ? {cookies: {secure: true, sameSite: 'Lax' as const}} : {}),
  },
  admin: {
    useAsTitle: 'email',
    components: {
      beforeListTable: ['./app/(payload)/admin/_components/learner-admin#CreateLearner', './app/(payload)/admin/_components/students#StudentsLink'],
      edit: {beforeDocumentControls: ['./app/(payload)/admin/_components/learner-admin#GoogleBinding']},
    },
  },
  endpoints: googleBindingEndpoints,
  access: {
    admin, create: admin, delete: admin,
    read: ({req}) => isAdmin(req) || (req.user ? {id: {equals: req.user.id}} : false),
    update: admin,
  },
  fields: [
    {name: 'googleOwnerPrincipal', type: 'checkbox', defaultValue: false, admin: {hidden: true},
     access: {create: () => false, update: () => false, read: () => false}},
    {name: 'googleSubject', type: 'text', unique: true, admin: {hidden: true},
     access: {create: () => false, update: () => false, read: () => false}},
    {name: 'name', type: 'text', label: 'שם', maxLength: 120,
     admin: {description: 'שם חובה בחשבון לומד.'}},
    {name: 'phone', type: 'text', label: 'טלפון', maxLength: 64},
    {name: 'marketingConsent', type: 'checkbox', label: 'הסכמה לדיוור', defaultValue: false},
    {name: 'marketingConsentAt', type: 'date', label: 'מועד הסכמה לדיוור', admin: {readOnly: true},
     access: {create: () => false, update: () => false}},
    {name: 'source', type: 'select', label: 'מקור', defaultValue: 'manual',
     options: studentSources.map(value => ({value, label: ({
          manual: 'ידני', csv_import: 'ייבוא CSV', smoove_import: 'ייבוא Smoove',
          payment_webhook: 'תשלום', other: 'אחר', coupon: 'קופון',
        } satisfies Record<StudentSource, string>)[value]}))},
    {name: 'externalIds', type: 'group', label: 'מזהים חיצוניים', fields: externalIdKeys.map((name, i) => ({
      name, type: 'text', label: ['Smoove', 'Brevo', 'לקוח במערכת תשלומים'][i], index: true, maxLength: 160,
    }))},
    {name: 'notes', type: 'textarea', label: 'הערות'},
    {name: 'learnerProgressReport', type: 'ui',
     admin: {components: {Field: './app/(payload)/admin/_components/progress-report#LearnerProgressReport'}}},
    {name: 'manageLearnerEnrollments', type: 'ui',
     admin: {components: {Field: './app/(payload)/admin/_components/student-enrollments#LearnerEnrollments'}}},
    {name: 'disabled', type: 'checkbox', defaultValue: false, required: true, label: 'חשבון מושבת'},
    {name: 'canPreviewDrafts', type: 'checkbox', defaultValue: false,
      label: 'תצוגה מקדימה של טיוטות',
      access: {create: admin, update: admin, read: admin},
      admin: {description: 'למנהלים בלבד: מאפשר צפייה בקורסי טיוטה ובשיעורי הטיוטה שלהם רק בהרשמה פעילה. שיעורים מפורסמים עתידיים נשארים מתוזמנים. אינו מעניק הרשמה ואינו משפיע על דפים ציבוריים או משימות מערכת.'}},
    {name: 'testUser', type: 'checkbox', defaultValue: false, required: true, label: 'משתמש בדיקה',
      admin: {description: 'חשבון בדיקה של הצוות: לא נספר בסטטיסטיקות ובנתוני הסקרים, יכול להיכנס בסיסמה דרך /login/test, ורואה תצוגה מקדימה של השאלונים.'}},
    {name:'loginEmailChangedAt',type:'date',label:'מועד שינוי כתובת הכניסה',admin:{readOnly:true},
      access:{create:()=>false,update:()=>false}},
    {name:'loginEmailChangedBy',type:'relationship',relationTo:'users',label:'כתובת הכניסה שונתה על ידי',admin:{readOnly:true},
      access:{create:()=>false,update:()=>false}},
    {name:'growLoginEmail',type:'ui',admin:{components:{Field:'./app/(payload)/admin/_components/grow-admin#LearnerLoginEmail'}}},
    {name:'learnerSuppression',type:'ui',admin:{components:{Field:'./app/(payload)/admin/_components/learner-suppression#LearnerSuppression'}}},
    {name: 'googleBoundAt', type: 'date', admin: {hidden: true},
     access: {create: () => false, update: () => false, read: () => false}},
    // Payload first-user bootstrap bypasses ordinary collection access; first user defaults to admin.
    {name: 'role', type: 'select', required: true, defaultValue: 'learner',
     label: 'תפקיד', options: [{value:'admin',label:'מנהל'}, {value:'learner',label:'לומד'}], saveToJWT: true},
  ],
  hooks: {
    beforeOperation: [restrictProductionRecovery],
    beforeChange: [({data, originalDoc}) => {
      const previous = originalDoc?.marketingConsent === true
      const consent = data.marketingConsent === undefined ? previous : data.marketingConsent === true
      return {...data, marketingConsent: consent, marketingConsentAt: consentTimestamp(previous, consent,
        originalDoc?.marketingConsentAt ?? null, () => new Date().toISOString())}
    }],
    beforeLogin: [
      ({req, user}) => {
        if (!passwordLoginAllowed(user) || !nativePasswordLoginAllowed(user.role, req.context, appEnvironment() === 'production')) {
          throw new APIError('האימייל או הסיסמה שגויים.', 401, null, true)
        }
      },
      async ({req, user}) => {
        if (req.context?.[testLoginContext] === true) await assertTestLoginEligible(req, user.id)
      },
    ],
    beforeValidate: [async ({data, originalDoc, operation, req}) => {
      if (operation === 'create' && !req.user && appEnvironment() === 'production') {
        if (req.context.firstAdmin !== firstAdminCapability) {
          throw new APIError('ליצירת מנהל הייצור הראשון יש להריץ את פקודת האתחול.', 403, null, true)
        }
        return {...data, role: 'admin'}
      }
      if (operation === 'create' && !req.user) {
        const {totalDocs} = await req.payload.count({collection: 'users', overrideAccess: true, req})
        if (totalDocs === 0) return {...data, role: 'admin'}
      }
      if (typeof data?.email === 'string') data.email = normalizeStudentEmail(data.email)
      const role = data?.role ?? originalDoc?.role ?? 'learner'
      if (role === 'learner') {
        const name = Object.hasOwn(data ?? {}, 'name') ? data?.name : originalDoc?.name
        const needsName = operation === 'create' || originalDoc?.role !== 'learner' ||
          Object.hasOwn(data ?? {}, 'name')
        if (needsName && (!name || typeof name !== 'string' || !name.trim())) {
          throw new APIError('יש להזין שם ללומד', 400, null, true)
        }
        if (typeof data?.name === 'string') data.name = data.name.trim()
        if (operation === 'create' && req.user?.role === 'admin' && (appEnvironment() === 'production' || !data?.password)) {
          return {...data, role: 'learner', password: randomBytes(32).toString('base64url')}
        }
      }
      return data
    }],
  },
}

export const Courses: CollectionConfig = {
  slug: 'courses',
  labels: {singular: 'קורס', plural: 'קורסים'},
  admin: {useAsTitle: 'title'},
  access: {read: courseRead, create: admin, update: admin, delete: admin},
  fields: [
    ...catalogFields,
    ...offeringFields,
    {name:'courseReconciliation',type:'ui',admin:{components:{Field:'./app/(payload)/admin/_components/course-reconciliation#CourseReconciliation'}}},
    {name:'courseWaitlist',type:'ui',admin:{components:{Field:'./app/(payload)/admin/_components/course-waitlist#CourseWaitlistField'}}},
    {name: 'courseOverview', type: 'ui',
     admin: {components: {Field: './app/(payload)/admin/_components/course-overview#CourseOverviewField'}}},
    {name: 'title', type: 'text', label: 'כותרת', required: true},
    {name: 'slug', type: 'text', unique: true, label: 'מזהה קורס לייבוא', maxLength: 100,
     hooks: {beforeValidate: [({value}) => typeof value === 'string' ? value.trim().toLowerCase() || null : value]},
     validate: (value: unknown) => !value || (typeof value === 'string' && /^(?=.*[a-z])[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value))
       ? true : 'יש להשתמש באותיות לטיניות קטנות, ספרות ומקפים, ולכלול אות אחת לפחות.'},
    {name: 'description', type: 'textarea', label: 'תיאור'},
    {name: 'format', type: 'select', required: true, defaultValue: 'document', label: 'סוג קורס',
     options: [{label: 'שיעורי טקסט ומסמכים', value: 'document'}, {label: 'סרטוני YouTube', value: 'video'}]},
    {name: 'state', type: 'select', label: 'מצב פרסום', options: [{value:'draft',label:'טיוטה'}, {value:'published',label:'מפורסם'}], defaultValue: 'draft', required: true},
    {name: 'interestFormOpen', type: 'checkbox', access:{update:legacyRegistrationAccess}, label: 'טופס התעניינות פתוח', defaultValue: false,
     admin: {description: 'הפעלת הטופס היא פעולת פרסום. אין להפעיל בלי אישור של אהרון. ברירת המחדל כבויה.'}},
    ...surveyCourseFields,
    surveyPlacementField('course'),
    ...growCourseFields,
    {name: 'courseProgressReport', type: 'ui',
     admin: {components: {Field: './app/(payload)/admin/_components/progress-report#CourseProgressReport'}}},
    {name: 'manageCourseEnrollments', type: 'ui',
     admin: {components: {Field: './app/(payload)/admin/_components/student-enrollments#CourseEnrollments'}}},
    {name: 'copyEmailSet', type: 'ui',
     admin: {components: {Field: './app/(payload)/admin/_components/copy-email-set#CopyEmailSet'}}},
  ],
  hooks: {
    beforeChange: [async ({data, originalDoc, operation, req}) => {
      requireSurveyWritesOpen()
      if (originalDoc) await lockSurveyEdits(req, originalDoc, data)
      if (!needsPublicationCheck(operation, data, originalDoc)) return data
      const fail = () => new APIError('לפני הפרסום יש לשמור טיוטה ולהוסיף לפחות שיעור מפורסם אחד עם תוכן תקין.', 400, null, true)
      if (!originalDoc?.id) throw fail()
      const format = data.format ?? originalDoc.format
      for (let page = 1; ; page += 1) {
        const lessons = await req.payload.find({
          collection: 'lessons', req, overrideAccess: true, depth: 0, limit: 50, page, sort: 'id',
          where: {and: [{course: {equals: originalDoc.id}}, {state: {equals: 'published'}}]},
          select: {youtubeUrl: true, body: true},
        })
        if (hasReadyLesson(format, lessons.docs)) return data
        if (!lessons.hasNextPage) throw fail()
      }
    }],
  },
}

export const Lessons: CollectionConfig = {
  slug: 'lessons',
  labels: {singular: 'שיעור', plural: 'שיעורים'},
  defaultSort: ['position', 'id'],
  admin: {useAsTitle: 'title', defaultColumns: ['title', 'course', 'position', 'publishAt', 'updatedAt']},
  access: {read: async args => {
    if (isAdmin(args.req)) return true
    const scope = await courseChildRead(args)
    // A scheduled lesson is withheld by Payload itself, so REST/find cannot
    // return its body, video URL or attachment to a learner.
    if (typeof scope !== 'object' || !args.req.user) return scope
    const viewer = await learnerViewer(args.req.payload.db.pool, args.req.user.id)
    return {and: [scope, visibilityWhere(lessonContent, await databaseNow(args.req.payload.db.pool), viewer)]}
  }, create: admin, update: admin, delete: admin},
  fields: [
    surveyPlacementField('lesson'),
    {name: 'course', type: 'relationship', label: 'קורס', relationTo: 'courses', required: true, index: true},
    {name: 'title', type: 'text', label: 'כותרת', required: true},
    {name: 'state', type: 'select', label: 'פרסום שיעור', required: true, defaultValue: 'published',
     options: [{value: 'published', label: 'מפורסם'}, {value: 'draft', label: 'טיוטה'}]},
    {name: 'publishAt', type: 'date', label: 'מועד פרסום ללומדים',
     admin: {
       date: {pickerAppearance: 'dayAndTime'},
       description: 'ריק: גלוי ללומדים מיד כשהשיעור מפורסם. תאריך עתידי: יוצג ללומדים רק מאותו מועד.',
       components: {Cell: './app/(payload)/admin/_components/lesson-publish-at#LessonPublishAtCell'},
     }},
    {
      name: 'position',
      label: 'מיקום בסדר השיעורים',
      type: 'number',
      required: true,
      defaultValue: 100,
      min: 1,
      max: 99999,
      validate: (value: unknown) =>
        typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 99999
          ? true
          : 'יש להזין מספר שלם בין 1 ל-99,999.',
      admin: {
        description: 'הלומדים רואים תחילה את השיעורים שמספרם נמוך יותר. השתמשו ב-10, 20, 30 כדי להשאיר מקום לשיעורים נוספים.',
      },
    },
    {name: 'youtubeUrl', type: 'text', label: 'קישור לסרטון YouTube',
     admin: {description: 'בקורס וידאו יש להדביק קישור HTTPS לסרטון שמאפשר הטמעה.'}},
    // Filled automatically from the existing IFrame player; no API key or scraping.
    {name: 'durationSeconds', type: 'number', label: 'משך הסרטון (שניות)', min: 1, max: 86400,
     admin: {readOnly: true, description: 'נשמר אוטומטית מהנגן כשהסרטון נטען.'}},
    {name: 'body', type: 'richText', label: 'תוכן שיעור', admin: {description: 'תוכן לשיעור בקורס טקסט בלבד.'}},
    {name: 'attachment', type: 'upload', label: 'קובץ מצורף', relationTo: 'media',
     admin: {description: 'קובץ עזר אופציונלי לקורס טקסט בלבד.'}},
  ],
  hooks: {
    beforeValidate: [async ({data, originalDoc, req}) => {
      const value = (field: string) => data && Object.hasOwn(data, field) ? data[field] : originalDoc?.[field]
      const relation = value('course')
      const courseId = typeof relation === 'object' && relation !== null ? relation.id : relation
      if (!courseId || value('state') === 'draft') return data
      const course = await req.payload.findByID({
        collection: 'courses', id: courseId, req, overrideAccess: true, depth: 0,
      })
      const youtubeUrl = value('youtubeUrl')
      const {invalidVideo, missingText} = lessonValidationErrors(course.format as 'video' | 'document', {
        videoId: youtubeVideoId(youtubeUrl),
        hasVideoUrl: typeof youtubeUrl === 'string' && youtubeUrl.trim().length > 0,
        hasText: Boolean(value('body')?.root?.children?.length),
      })
      if (invalidVideo || missingText) {
        throw new ValidationError({collection: 'lessons', errors: [
          ...(invalidVideo ? [{path: 'youtubeUrl', message: 'יש להזין קישור HTTPS תקין לסרטון YouTube.'}] : []),
          ...(missingText ? [{path: 'body', message: 'יש להזין תוכן לשיעור בקורס טקסט.'}] : []),
        ]})
      }
      return data
    }],
  },
}

export const Enrollments: CollectionConfig = {
  slug: 'enrollments',
  labels: {singular: 'הרשמה', plural: 'הרשמות'},
  access: {read: admin, create: admin, update: admin, delete: admin},
  indexes: [{fields: ['course', 'user'], unique: true}],
  fields: [
    {name:'revokedAt',type:'date',label:'מועד ביטול גישה',admin:{readOnly:true}},
    {name:'revokedReason',type:'text',label:'סיבת ביטול גישה',admin:{readOnly:true}},
    {name:'emailsUnsubscribedAt',type:'date',label:'הסרה ממיילי הקורס',admin:{readOnly:true}},
    {name: 'course', type: 'relationship', label: 'קורס', relationTo: 'courses', required: true},
    {name: 'user', type: 'relationship', label: 'לומד', relationTo: 'users', required: true,
     filterOptions: {role: {equals: 'learner'}}},
  ],
}

export const Media: CollectionConfig = {
  slug: 'media',
  labels: {singular: 'קובץ מדיה', plural: 'קובצי מדיה'},
  // Render free storage is ephemeral; only a synthetic boot fixture is allowed there.
  access: {
    read: mediaRead,
    create: ({req}) => !isRenderStaging() && isAdmin(req),
    update: ({req}) => !isRenderStaging() && isAdmin(req),
    delete: ({req}) => !isRenderStaging() && isAdmin(req),
  },
  upload: {
    staticDir: mediaDirectory(),
    mimeTypes: ['application/pdf'],
    modifyResponseHeaders: ({headers}) => {
      headers.set('Cache-Control', 'private, no-store')
      headers.set('X-Content-Type-Options', 'nosniff')
      headers.set('Content-Disposition', 'attachment')
      return headers
    },
  },
  fields: [{name: 'course', type: 'relationship', label: 'קורס', relationTo: 'courses', required: true, index: true}],
}

for (const collection of [Courses, Lessons, Media]) protectContent(collection)
