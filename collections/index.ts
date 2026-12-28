import {isSeedCoursePublication} from '../deployment/seed-course-publication.ts'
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
import type { Access, CollectionConfig, Field, PayloadRequest } from 'payload'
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
  labels: {singular: 'User', plural: 'Users'},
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
    {name: 'googleOwnerPrincipal', label: "Google owner principal", type: 'checkbox', defaultValue: false, admin: {hidden: true},
     access: {create: () => false, update: () => false, read: () => false}},
    {name: 'googleSubject', label: "Google subject", type: 'text', unique: true, admin: {hidden: true},
     access: {create: () => false, update: () => false, read: () => false}},
    {name: 'name', type: 'text', label: 'Name', maxLength: 120,
     admin: {description: 'Required for learner accounts.'}},
    {name: 'phone', type: 'text', label: 'Phone', maxLength: 64},
    {name: 'marketingConsent', type: 'checkbox', label: 'Marketing consent', defaultValue: false},
    {name: 'marketingConsentAt', type: 'date', label: 'Marketing consent recorded at', admin: {readOnly: true},
     access: {create: () => false, update: () => false}},
    {name: 'source', type: 'select', label: 'Source', defaultValue: 'manual',
     options: studentSources.map(value => ({value, label: ({
          manual: 'Manual', csv_import: 'CSV import', smoove_import: 'Smoove import',
          payment_webhook: 'Payment', other: 'Other', coupon: 'Coupon',
        } satisfies Record<StudentSource, string>)[value]}))},
    {name: 'externalIds', type: 'group', label: 'External IDs', fields: externalIdKeys.map((name, i) => ({
      name, type: 'text', label: ['Smoove ID', 'Brevo ID', 'Payment customer ID'][i], index: true, maxLength: 160,
    }))},
    {name: 'notes', type: 'textarea', label: 'Notes'},
    {name: 'learnerProgressReport', label: "Learner progress report", type: 'ui',
     admin: {components: {Field: './app/(payload)/admin/_components/progress-report#LearnerProgressReport'}}},
    {name: 'manageLearnerEnrollments', label: "Manage learner enrollments", type: 'ui',
     admin: {components: {Field: './app/(payload)/admin/_components/student-enrollments#LearnerEnrollments'}}},
    {name: 'disabled', type: 'checkbox', defaultValue: false, required: true, label: 'Account disabled'},
    {name: 'canPreviewDrafts', type: 'checkbox', defaultValue: false,
      label: 'Draft preview access',
      access: {create: admin, update: admin, read: admin},
      admin: {description: 'Administrator-controlled. Allows previewing draft courses and their draft lessons with an active enrollment. Future published lessons remain scheduled. Does not grant enrollment or affect public pages or background jobs.'}},
    {name: 'testUser', type: 'checkbox', defaultValue: false, required: true, label: 'Test user',
      admin: {description: 'Team test account. Excluded from statistics and survey results. Can sign in with a password at /login/test and preview surveys.'}},
    {name:'loginEmailChangedAt',type:'date',label:'Login email changed at',admin:{readOnly:true},
      access:{create:()=>false,update:()=>false}},
    {name:'loginEmailChangedBy',type:'relationship',relationTo:'users',label:'Login email changed by',admin:{readOnly:true},
      access:{create:()=>false,update:()=>false}},
    {name:'growLoginEmail', label: "Grow login email",type:'ui',admin:{components:{Field:'./app/(payload)/admin/_components/grow-admin#LearnerLoginEmail'}}},
    {name:'learnerSuppression', label: "Learner suppression",type:'ui',admin:{components:{Field:'./app/(payload)/admin/_components/learner-suppression#LearnerSuppression'}}},
    {name: 'googleBoundAt', label: "Google bound at", type: 'date', admin: {hidden: true},
     access: {create: () => false, update: () => false, read: () => false}},
    // Payload first-user bootstrap bypasses ordinary collection access; first user defaults to admin.
    {name: 'role', type: 'select', required: true, defaultValue: 'learner',
     label: 'Role', options: [{value:'admin',label:'Administrator'}, {value:'learner',label:'Learner'}], saveToJWT: true},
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
          throw new APIError('Run the bootstrap command to create the first production administrator.', 403, null, true)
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
          throw new APIError(req.user?.role === 'admin' ? 'Enter a name for the learner.' : 'יש להזין שם ללומד', 400, null, true)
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
  labels: {singular: 'Course', plural: 'Courses'},
  admin: {useAsTitle: 'title'},
  access: {read: courseRead, create: admin, update: admin, delete: admin},
  fields: [
    ...catalogFields,
    ...offeringFields,
    {name:'courseReconciliation',label:'Offering and waitlist',type:'ui',admin:{components:{Field:'./app/(payload)/admin/_components/course-reconciliation#CourseReconciliation'}}},
    {name:'courseWaitlist', label: "Course waitlist",type:'ui',admin:{components:{Field:'./app/(payload)/admin/_components/course-waitlist#CourseWaitlistField'}}},
    {name: 'courseOverview', label: "Course overview", type: 'ui',
     admin: {components: {Field: './app/(payload)/admin/_components/course-overview#CourseOverviewField'}}},
    {name: 'title', type: 'text', label: 'Title', required: true},
    {name: 'slug', type: 'text', unique: true, label: 'Import slug', maxLength: 100,
     hooks: {beforeValidate: [({value}) => typeof value === 'string' ? value.trim().toLowerCase() || null : value]},
     validate: (value: unknown) => !value || (typeof value === 'string' && /^(?=.*[a-z])[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value))
       ? true : 'Use lowercase Latin letters, numbers and hyphens, with at least one letter.'},
    {name: 'description', type: 'textarea', label: 'Description'},
    {name: 'format', type: 'select', required: true, defaultValue: 'document', label: 'Course format',
     options: [{label: 'Text and documents', value: 'document'}, {label: 'YouTube videos', value: 'video'}]},
    {name: 'state', type: 'select', label: 'Publication status', options: [{value:'draft',label:'Draft'}, {value:'published',label:'Published'}], defaultValue: 'draft', required: true},
    {name: 'interestFormOpen', type: 'checkbox', access:{update:legacyRegistrationAccess}, label: 'Interest form open', defaultValue: false,
     admin: {description: 'Opening this form publishes it. Aharon\'s approval is required. Off by default.'}},
    // Phase 2: preserve legacy storage and runtime fallback; hide only Admin editors.
    ...surveyCourseFields.map(field => ({...field, admin: {...field.admin, hidden: true}} as Field)),
    surveyPlacementField('course'),
    ...growCourseFields,
    {name: 'courseProgressReport', label: "Course progress report", type: 'ui',
     admin: {components: {Field: './app/(payload)/admin/_components/progress-report#CourseProgressReport'}}},
    {name: 'manageCourseEnrollments', label: "Manage course enrollments", type: 'ui',
     admin: {components: {Field: './app/(payload)/admin/_components/student-enrollments#CourseEnrollments'}}},
    {name: 'copyEmailSet', label: "Copy email set", type: 'ui',
     admin: {components: {Field: './app/(payload)/admin/_components/copy-email-set#CopyEmailSet'}}},
  ],
  hooks: {
    beforeChange: [async ({data, originalDoc, operation, req}) => {
      requireSurveyWritesOpen()
      if (originalDoc) await lockSurveyEdits(req, originalDoc, data)
      if (!needsPublicationCheck(operation, data, originalDoc)) return data
      const fail = () => new APIError('Save a draft and add at least one published lesson with valid content before publishing.', 400, null, true)
      if (!originalDoc?.id) {
        if (operation === 'create' && isSeedCoursePublication(req, data)) return data
        throw fail()
      }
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
  labels: {singular: 'Lesson', plural: 'Lessons'},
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
    {name: 'course', type: 'relationship', label: 'Course', relationTo: 'courses', required: true, index: true},
    {name: 'title', type: 'text', label: 'Title', required: true},
    {name: 'state', type: 'select', label: 'Publication status', required: true, defaultValue: 'published',
     options: [{value: 'published', label: 'Published'}, {value: 'draft', label: 'Draft'}]},
    {name: 'publishAt', type: 'date', label: 'Available to learners at',
     admin: {
       date: {pickerAppearance: 'dayAndTime'},
       description: 'Leave blank to make a published lesson available immediately. A future date makes it available from that time.',
       components: {Cell: './app/(payload)/admin/_components/lesson-publish-at#LessonPublishAtCell'},
     }},
    {
      name: 'position',
      label: 'Lesson order',
      type: 'number',
      required: true,
      defaultValue: 100,
      min: 1,
      max: 99999,
      validate: (value: unknown) =>
        typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 99999
          ? true
          : 'Enter a whole number from 1 to 99,999.',
      admin: {
        description: 'Learners see lower numbers first. Use 10, 20, 30 to leave space for additional lessons.',
      },
    },
    {name: 'youtubeUrl', type: 'text', label: 'YouTube video URL',
     admin: {description: 'For video courses, paste an HTTPS URL for a video that allows embedding.'}},
    // Filled automatically from the existing IFrame player; no API key or scraping.
    {name: 'durationSeconds', type: 'number', label: 'Video duration (seconds)', min: 1, max: 86400,
     admin: {readOnly: true, description: 'Saved automatically when the video loads in the player.'}},
    {name: 'body', type: 'richText', label: 'Lesson content', admin: {description: 'Content for text-based courses only.'}},
    {name: 'attachment', type: 'upload', label: 'Attachment', relationTo: 'media',
     admin: {description: 'Optional supporting file for text-based courses only.'}},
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
          ...(invalidVideo ? [{path: 'youtubeUrl', message: 'Enter a valid HTTPS YouTube video URL.'}] : []),
          ...(missingText ? [{path: 'body', message: 'Enter lesson content for a text-based course.'}] : []),
        ]})
      }
      return data
    }],
  },
}

export const Enrollments: CollectionConfig = {
  slug: 'enrollments',
  labels: {singular: 'Enrollment', plural: 'Enrollments'},
  access: {read: admin, create: admin, update: admin, delete: admin},
  indexes: [{fields: ['course', 'user'], unique: true}],
  fields: [
    {name:'revokedAt',type:'date',label:'Access revoked at',admin:{readOnly:true}},
    {name:'revokedReason',type:'text',label:'Access revocation reason',admin:{readOnly:true}},
    {name:'emailsUnsubscribedAt',type:'date',label:'Course emails unsubscribed at',admin:{readOnly:true}},
    {name: 'course', type: 'relationship', label: 'Course', relationTo: 'courses', required: true},
    {name: 'user', type: 'relationship', label: 'Learner', relationTo: 'users', required: true,
     filterOptions: {role: {equals: 'learner'}}},
  ],
}

export const Media: CollectionConfig = {
  slug: 'media',
  labels: {singular: 'Media file', plural: 'Media files'},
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
  fields: [{name: 'course', type: 'relationship', label: 'Course', relationTo: 'courses', required: true, index: true}],
}

for (const collection of [Courses, Lessons, Media]) protectContent(collection)
