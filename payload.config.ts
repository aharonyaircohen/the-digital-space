import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { postgresAdapter } from '@payloadcms/db-postgres'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import { buildConfig } from 'payload'
import { Courses, Lessons, Enrollments, Media, Users } from './collections'
import { validateConnection } from './staging/environment'
const baseDir = path.dirname(fileURLToPath(import.meta.url))
const { PAYLOAD_SECRET: secret, DATABASE_URL: connectionString } = process.env
if (!secret || secret.length < 32 || !connectionString) {
  throw new Error('Set a local test database URL and a unique PAYLOAD_SECRET (32+ characters)')
}
const serverURL = validateConnection(connectionString)
export default buildConfig({
  secret,
  ...(serverURL ? { serverURL, csrf: [serverURL] } : {}),
  routes: { api: '/admin/api' },
  admin: { user: Users.slug, importMap: { baseDir } },
  collections: [Users, Courses, Lessons, Enrollments, Media],
  editor: lexicalEditor(),
  db: postgresAdapter({ pool: { connectionString }, push: !serverURL, migrationDir: path.join(baseDir, 'migrations') }),
  typescript: { outputFile: path.join(baseDir, 'payload-types.ts') },
  upload: { limits: { fileSize: 8 * 1024 * 1024 }, abortOnLimit: true },
  i18n: { fallbackLanguage: 'en' },
})
