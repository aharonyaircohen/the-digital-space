import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { postgresAdapter } from '@payloadcms/db-postgres'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import { buildConfig } from 'payload'
import { Courses, Lessons, Enrollments, Media, Users } from './collections'
import { mediaStoragePlugin } from './storage/s3'
import { applyPasswordSessionPolicy } from './auth/user-access'
import { studentEndpoints } from './students/endpoints'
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
  endpoints: studentEndpoints,
  collections: [Users, Courses, Lessons, Enrollments, Media],
  editor: lexicalEditor(),
  plugins: [mediaStoragePlugin(mediaStorage)],
  db: postgresAdapter({
    pool: { connectionString: databaseURL, ...(mode === 'production' ? { connectionTimeoutMillis: 5_000 } : {}) },
    push: mode === 'local',
    disableCreateDatabase: mode === 'production',
    migrationDir: path.join(baseDir, 'migrations'),
  }),
  typescript: { outputFile: path.join(baseDir, 'payload-types.ts') },
  upload: { limits: { fileSize: 8 * 1024 * 1024 }, abortOnLimit: true },
  i18n: { fallbackLanguage: 'en' },
})
