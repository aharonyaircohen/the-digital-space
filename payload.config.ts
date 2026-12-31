import {journeyEndpoints} from './journey/endpoints'
import {masaGateEndpoints} from './emails/readiness/endpoints'
import {masaOperationsSQL} from './emails/readiness/operations-schema'
import {cohortBindingTables,cohortBindingsSQL,extendCohortBindingSchema} from './emails/readiness/bindings'
import {readinessTables,readinessSchemaSQL} from './emails/readiness/schema'
import {simulationTables,ensureLocalSimulationSchema} from './simulation/schema'
import {assertConversionRuntime} from './conversion/runtime-role'
import {conversionCollections} from './conversion/model'
import {conversionEndpoints} from './conversion/endpoints'
import {conversionInternalTables,ensureLocalConversionSchema} from './conversion/local-schema'
import {approvedManifestChecks} from './offering/approved-manifest-constraints'
import {courseReconciliationEndpoints} from './admin/course-reconciliation-endpoints'
import {waitlistChecks} from './waitlist/constraints'
import {waitlistCollections} from './waitlist/model'
import {waitlistEndpoints} from './waitlist/endpoints'
import {waitlistInternalTables, ensureLocalWaitlistSchema} from './waitlist/local-schema'
import {OfferingPolicies} from './offering/policies'
import {offeringInternalTables, ensureLocalOfferingSchema} from './offering/local-schema'
import { Surveys, SurveyRevisions, SurveyAssignments } from './surveys/model'
import { ensureLocalSurveySchema, surveyInternalTables } from './surveys/local-schema'
import {lifecycleAudit} from './cms/audit'
import {assertRestrictedRuntime} from './cms/runtime-role'
import {retentionSQL} from './cms/protections'
import {articleBytes} from './storage/article-bytes'
import {SiteArticles, SiteArticleMedia} from './site/articles'
import { SitePages, SiteMenus, SiteSystems, SiteJourneys } from './site/collections'
import { en } from '@payloadcms/translations/languages/en'
import { payloadLogger } from './ops/payload-log'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { bigint, integer, check, index, unique, uniqueIndex, uuid, foreignKey, text, boolean } from 'drizzle-orm/pg-core'
import { sql, postgresAdapter } from '@payloadcms/db-postgres'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import { buildConfig } from 'payload'
import { Courses, Lessons, Enrollments, Media, Users } from './collections'
import { mediaStoragePlugin } from './storage/s3'
import { applyPasswordSessionPolicy } from './auth/user-access'
import { studentEndpoints } from './students/endpoints'
import { LessonProgressRecords, DomainEvents } from './progress/collections'
import { progressEndpoints } from './progress/endpoints'
import { SurveyResponses } from './surveys/collection'
import { surveyEndpoints } from './surveys/endpoints'
import { surveyVerificationEndpoints } from './surveys/verification-endpoints'
import { WebhookInbox } from './integrations/collections'
import { integrationEndpoints } from './integrations/endpoints'
import { Payments } from './grow/collection'
import { growEndpoints } from './grow/endpoints'
import { CourseConsents } from './landing/collection'
import { CourseScreenings } from './landing/screening-collection'
import { CourseInterest, CourseInterestAttempts } from './landing/interest-collection'
import { CouponGuesses, CouponRedemptions, Coupons } from './landing/coupons'
import { paymentExportEndpoints } from './landing/export'
import { interestEndpoints } from './landing/interest-endpoints'
import { unpaidConsentsEndpoints } from './landing/unpaid-consents-endpoints'
import { CourseEmails, EmailSends, EmailTestSends } from './emails/collections'
import { EmailSuppressions } from './emails/suppression-collection'
import { emailEndpoints } from './emails/endpoints'
import { suppressionEndpoints } from './emails/suppression-endpoints'
import { courseOverviewEndpoints } from './admin/course-overview-endpoints'
import { emailJobHeartbeatEndpoints } from './admin/email-job-heartbeat-endpoints'
import { readAppConfig } from './staging/environment'
import { ensureEmailSuppressionSql } from './emails/normalize-address'
const baseDir = path.dirname(fileURLToPath(import.meta.url))
const { databaseURL, mode, secret, serverURL, mediaStorage } = readAppConfig()
export default buildConfig({
  secret,
  logger: payloadLogger,
  onInit: async payload => {
    if (mode !== 'local') await assertRestrictedRuntime(payload.db.pool)
    applyPasswordSessionPolicy(payload)
    // Schema-push local databases never run migrations, so bootstrap the SQL function and
    // dispatch-lock trigger there. Staging/production get both from the migration.
    if (mode === 'local') {
      await ensureEmailSuppressionSql(payload.db.pool)
      await ensureLocalSurveySchema(payload.db.pool)
      await ensureLocalOfferingSchema(payload.db.pool)
      await ensureLocalWaitlistSchema(payload.db.pool)
      await ensureLocalConversionSchema(payload.db.pool)
      await ensureLocalSimulationSchema(payload.db.pool)
      await payload.db.pool.query(readinessSchemaSQL)
      await payload.db.pool.query(cohortBindingsSQL)
      await payload.db.pool.query(masaOperationsSQL)
      await payload.db.pool.query(retentionSQL)
    }
    if(process.env.WAITLIST_CONVERSION_ENABLED==='true')await assertConversionRuntime(payload.db.pool)
  },
  ...(serverURL ? { serverURL, csrf: [serverURL] } : {}),
  routes: { api: '/admin/api' },
  admin: {
    user: Users.slug, importMap: {baseDir},
    components: {
      afterDashboard: [
        './app/(payload)/admin/_components/email-job-heartbeat#EmailJobHeartbeatBanner',
        './app/(payload)/admin/_components/course-overview#DashboardCourseOverview',
        './app/(payload)/admin/_components/course-email-preview#CourseEmailPreviewLink',
      ],
      views: {waitlistConversion:{path:'/waitlist-conversion',Component:'./app/(payload)/admin/_components/waitlist-conversion#WaitlistConversionView'},students: {path: '/students', Component: './app/(payload)/admin/_components/students#StudentsView'}, unpaidConsents: {path: '/unpaid-consents', Component: './app/(payload)/admin/_components/unpaid-consents#UnpaidConsentsView'}, emailPreview: {path: '/email-preview', Component: './app/(payload)/admin/_components/course-email-preview#CourseEmailPreviewView'}},
    },
  },
  endpoints: [...journeyEndpoints,...masaGateEndpoints, ...conversionEndpoints, ...courseReconciliationEndpoints, ...waitlistEndpoints, ...studentEndpoints, ...progressEndpoints, ...surveyEndpoints, ...surveyVerificationEndpoints, ...integrationEndpoints, ...growEndpoints, ...paymentExportEndpoints, ...unpaidConsentsEndpoints, ...interestEndpoints, ...emailEndpoints, ...suppressionEndpoints, ...courseOverviewEndpoints, ...emailJobHeartbeatEndpoints],
  collections: [...conversionCollections, ...waitlistCollections, OfferingPolicies, SiteArticles, SiteArticleMedia, SitePages, SiteMenus, SiteSystems, SiteJourneys, Users, Courses, Lessons, Enrollments, Media, LessonProgressRecords, DomainEvents, Surveys, SurveyRevisions, SurveyAssignments, SurveyResponses, WebhookInbox, Payments, CourseConsents, CourseScreenings, CourseInterest, CourseInterestAttempts, Coupons, CouponRedemptions, CouponGuesses, CourseEmails, EmailSends, EmailTestSends, EmailSuppressions],
  editor: lexicalEditor(),
  plugins: [mediaStoragePlugin(mediaStorage)],
  db: postgresAdapter({
    pool: { connectionString: databaseURL, ...(mode === 'production' ? { connectionTimeoutMillis: 5_000 } : {}) },
    push: mode === 'local',
    beforeSchemaInit: [({adapter, schema}) => {
      // Progress cannot outlive its lesson or learner.
      for (const column of Object.values(adapter.rawTables.lesson_progress.columns)) {
        if (column.reference) column.reference.onDelete = 'cascade'
      }
      for (const column of Object.values(adapter.rawTables.survey_responses.columns)) {
        if (column.reference) column.reference.onDelete = 'restrict'
      }
      for (const name of ['surveys','survey_revisions','survey_assignments']) {
        for (const column of Object.values(adapter.rawTables[name].columns)) {
          if (column.reference) column.reference.onDelete = 'restrict'
        }
      }
      for (const name of ['course_registration_policies','course_waitlist_configurations','course_cohorts','course_waitlist_entries','course_waitlist_status_events','registration_offerings','waitlist_invitations','conversion_dispatches','conversion_journal']) {
        for (const column of Object.values(adapter.rawTables[name].columns)) {if (column.reference) column.reference.onDelete = 'restrict'}
      }
      for(const name of ['registration_offerings','waitlist_invitations','conversion_dispatches']) {
        for(const key of ['revision','openingRevision','capacity','recommendedMinimum']) {
          if(adapter.rawTables[name].columns[key])adapter.rawTables[name].columns[key]={...adapter.rawTables[name].columns[key],type:'integer'}
        }
      }
      // The command/migration schema predates Payload's relationship _id suffix.
      adapter.rawTables.conversion_dispatches.columns.approvedBy={...adapter.rawTables.conversion_dispatches.columns.approvedBy,name:'approved_by'}
      adapter.rawTables.conversion_journal.columns.commandId={...adapter.rawTables.conversion_journal.columns.commandId,type:'uuid'}
      const revisions = adapter.rawTables.survey_revisions.columns
      revisions.revision = {...revisions.revision, type: 'integer'}
      // Field reads are admin-only (therefore optional in API types), while the
      // persisted capability is always false or true, matching its migration.
      adapter.rawTables.users.columns.canPreviewDrafts = {
        ...adapter.rawTables.users.columns.canPreviewDrafts, notNull: true,
      }
      const enrollments = adapter.rawTables.enrollments.columns
      enrollments.revokedReason = {...enrollments.revokedReason, type:'text'}
      const inbox = adapter.rawTables.webhook_inbox.columns
      inbox.error = {...inbox.error, type: 'text'}
      inbox.receivedAt = {...inbox.receivedAt, default: sql`now()`}
      const outbox = adapter.rawTables.domain_events.columns
      outbox.nextAttemptAt = {...outbox.nextAttemptAt, default: sql`now()`}
      outbox.lastError = {...outbox.lastError, type: 'text'}
      for (const name of ['userId', 'courseId', 'attempts']) {
        outbox[name] = {...outbox[name], type: 'integer'}
      }
      const sends = adapter.rawTables.email_sends.columns
      sends.attempts = {...sends.attempts, type: 'integer'}
      sends.idempotencyKey = {...sends.idempotencyKey, notNull: true, default: sql`gen_random_uuid()`}
      return schema
    }],
    afterSchemaInit: [({schema, extendTable, adapter}) => {
      Object.assign(schema.tables, cohortBindingTables, readinessTables, simulationTables, conversionInternalTables, surveyInternalTables, offeringInternalTables, waitlistInternalTables)
      for (const name of ['course_registration_policies','course_waitlist_configurations','course_cohorts','course_waitlist_entries','course_waitlist_status_events','waitlist_rate_buckets']) {
        extendTable({table:schema.tables[name],extraConfig:() => Object.fromEntries(waitlistChecks.filter(c=>c.table===name).map(c=>[c.name,check(c.name,sql.raw(c.expression))]))})
      }
      extendTable({table:schema.tables.course_cohorts,extraConfig:table=>({
        courseKey:unique('waitlist_cohort_key').on(table.course,table.key),
        identity:unique('waitlist_cohort_identity').on(table.id,table.course),
      })})
      extendCohortBindingSchema({schema,extendTable,adapter})
      extendTable({table:schema.tables.course_waitlist_entries,extraConfig:table=>({
        cohortCourse:foreignKey({name:'waitlist_entry_cohort_course',columns:[table.cohort,table.course],foreignColumns:[schema.tables.course_cohorts.id,schema.tables.course_cohorts.course]}).onDelete('restrict'),
        email:uniqueIndex('waitlist_course_email').on(table.course,table.emailNormalized).where(sql`${table.emailNormalized} IS NOT NULL`),
        phone:uniqueIndex('waitlist_course_phone').on(table.course,table.phoneNormalized).where(sql`${table.phoneNormalized} IS NOT NULL`),
        courseStatus:index('waitlist_course_status_created').on(table.course,table.status,table.createdAt,table.id),
        cohortStatus:index('waitlist_cohort_status_created').on(table.course,table.cohort,table.status,table.createdAt,table.id),
      })})
      extendTable({table:schema.tables.waitlist_command_audit,extraConfig:table=>({
        course:foreignKey({name:'waitlist_audit_course',columns:[table.courseId],foreignColumns:[schema.tables.courses.id]}).onDelete('restrict'),
        actor:foreignKey({name:'waitlist_audit_actor',columns:[table.actorId],foreignColumns:[schema.tables.users.id]}).onDelete('restrict'),
      })})
      extendTable({table:schema.tables.offering_approved_manifests,extraConfig:table=>({
        ...Object.fromEntries(approvedManifestChecks.map(c=>[c.name,check(c.name,sql.raw(c.expression))])),
        course:foreignKey({name:'offering_approved_manifests_course_id_fkey',columns:[table.courseId],foreignColumns:[schema.tables.courses.id]}).onDelete('restrict'),
      })})
      // Preserve server-only payment evidence across local schema-push restarts.
      extendTable({table: schema.tables.payments, columns: {
        policyHistoryId: bigint('policy_history_id', {mode: 'number'}).references(() => schema.tables.offering_policy_history.id, {onDelete: 'restrict'}),
        checkoutIntentId: uuid('checkout_intent_id').references(() => schema.tables.checkout_intents.id, {onDelete: 'restrict'}),
        growMakeReference: text('grow_make_reference'),
        approvalEligible: boolean('approval_eligible').notNull().default(false),
      }})
      extendTable({table:schema.tables.payments,columns:{conversionCheckoutId:uuid('conversion_checkout_id').references(()=>schema.tables.conversion_checkouts.id,{onDelete:'restrict'})}})
      extendTable({table:schema.tables.enrollments,columns:{conversionOfferingId:integer('conversion_offering_id').references(()=>schema.tables.registration_offerings.id,{onDelete:'restrict'}),conversionCheckoutId:uuid('conversion_checkout_id').references(()=>schema.tables.conversion_checkouts.id,{onDelete:'restrict'})}})
      // A referenced policy key is a unique constraint, not a standalone index.
      // Drizzle's introspector treats FK-backed indexes as constraint-generated.
      extendTable({table: schema.tables.offering_policies, extraConfig: table => ({policyKey: unique('offering_policies_key_key').on(table.key)})})
      schema.tables.article_media_bytes = articleBytes
      schema.tables.cms_lifecycle_audit = lifecycleAudit
      extendTable({table: schema.tables.survey_responses, extraConfig: table => ({legacyCourseStage: uniqueIndex('user_course_stage_idx').on(table.user,table.course,table.stage)})})
      extendTable({
        table: schema.tables.users,
        extraConfig: table => ({
          smooveIdUnique: uniqueIndex('users_smoove_id_unique_idx').on(table.externalIds_smooveId)
            .where(sql`${table.externalIds_smooveId} IS NOT NULL`),
        }),
      })
      extendTable({
        table: schema.tables.domain_events,
        extraConfig: table => ({
          progressReferences: check('domain_events_progress_references', sql`${table.type}::text = 'grow_approve_transaction' OR (${table.userId} IS NOT NULL AND ${table.courseId} IS NOT NULL)`),
          pending: index('domain_events_processed_at_idx').on(table.processedAt).where(sql`${table.processedAt} IS NULL`),
          due: index('domain_events_due_idx').on(table.nextAttemptAt, table.id).where(
            sql`${table.processedAt} IS NULL AND ${table.status} IN ('pending','failed')`,
          ),
        }),
      })
      extendTable({
        table: schema.tables.coupons,
        extraConfig: table => ({
          courseCode: uniqueIndex('coupons_course_code_idx').on(table.course, table.code),
        }),
      })
      extendTable({
        table: schema.tables.coupon_redemptions,
        extraConfig: table => ({
          courseEmail: uniqueIndex('coupon_redemptions_course_email_idx').on(table.course, table.email),
        }),
      })
      extendTable({
        table: schema.tables.email_suppressions,
        extraConfig: table => ({
          activeEmail: uniqueIndex('email_suppressions_email_active_idx').on(table.email)
            .where(sql`${table.clearedAt} IS NULL`),
        }),
      })
      return schema
    }],
    disableCreateDatabase: mode === 'production',
    migrationDir: path.join(baseDir, 'migrations'),
  }),
  typescript: { outputFile: path.join(baseDir, 'payload-types.ts') },
  upload: { limits: { fileSize: 8 * 1024 * 1024 }, abortOnLimit: true },
  i18n: { fallbackLanguage: 'en', supportedLanguages: {en} },
})
