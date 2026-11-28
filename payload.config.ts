import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { index } from 'drizzle-orm/pg-core'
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
import { readAppConfig } from './staging/environment'
const baseDir = path.dirname(fileURLToPath(import.meta.url))
const { databaseURL, mode, secret, serverURL, mediaStorage } = readAppConfig()
export default buildConfig({
  secret,
  onInit: applyPasswordSessionPolicy,
  ...(serverURL ? { serverURL, csrf: [serverURL] } : {}),
  routes: { api: '/admin/api' },
  admin: {
    user: Users.slug, importMap: {baseDir},
    components: {views: {students: {path: '/students', Component: './app/(payload)/admin/_components/students#StudentsView'}}},
  },
  endpoints: [...studentEndpoints, ...progressEndpoints, ...surveyEndpoints],
  collections: [Users, Courses, Lessons, Enrollments, Media, LessonProgressRecords, DomainEvents, SurveyResponses],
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
        if (column.reference) column.reference.onDelete = 'cascade'
      }
      const outbox = adapter.rawTables.domain_events.columns
      outbox.lastError = {...outbox.lastError, type: 'text'}
      for (const name of ['userId', 'courseId', 'attempts']) {
        outbox[name] = {...outbox[name], type: 'integer'}
      }
      return schema
    }],
    afterSchemaInit: [({schema, extendTable}) => {
      extendTable({
        table: schema.tables.domain_events,
        extraConfig: table => ({
          pending: index('domain_events_processed_at_idx').on(table.processedAt).where(sql`${table.processedAt} IS NULL`),
        }),
      })
      return schema
    }],
    disableCreateDatabase: mode === 'production',
    migrationDir: path.join(baseDir, 'migrations'),
  }),
  typescript: { outputFile: path.join(baseDir, 'payload-types.ts') },
  upload: { limits: { fileSize: 8 * 1024 * 1024 }, abortOnLimit: true },
  i18n: { fallbackLanguage: 'en' },
})
