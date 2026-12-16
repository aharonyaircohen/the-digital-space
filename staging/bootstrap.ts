// Runs before binding the public listener. Test identities and authored content only.
import { getPayload, type Payload } from 'payload'
import config from '../payload.config'
import { isRenderStaging } from './environment'
import { bootstrapSyntheticCourses } from './bootstrap-synthetic-courses'

const ownerEmail = 'demo-admin@example.invalid'
const learnerEmail = 'demo-viewer@example.invalid'
function password(name: string) {
  const value = process.env[name]
  if (!value || !/^[a-f0-9]{48,}$/i.test(value)) {
    throw new Error(name + ' must be a separately generated 48+ character hexadecimal secret')
  }
  return value
}

async function ensureUser(payload: Payload, email: string, role: 'admin' | 'learner', password: string) {
  const found = (await payload.find({collection: 'users', where: {email: {equals: email}}, limit: 1})).docs[0]
  if (found) {
    if (found.role !== role) throw new Error('Refusing to change an unexpected staging account role')
    return found
  }
  if (role === 'admin' && (await payload.count({collection: 'users'})).totalDocs !== 0) {
    throw new Error('Refusing to add a bootstrap admin to a non-empty unrecognized database')
  }
  return payload.create({collection: 'users', data: {email, disabled: false, testUser: false, name: role === 'learner' ? 'Demo learner' : undefined, role, password}, overrideAccess: true})
}

let payload: Payload | undefined
try {
  if (!isRenderStaging()) throw new Error('This bootstrap is for explicit Render staging only')
  const adminPassword = password('STAGING_ADMIN_PASSWORD')
  const viewerPassword = password('STAGING_VIEWER_PASSWORD')
  if (adminPassword === viewerPassword) throw new Error('Admin and viewer credentials must differ')
  payload = await getPayload({config})
  await ensureUser(payload, ownerEmail, 'admin', adminPassword)
  const learner = await ensureUser(payload, learnerEmail, 'learner', viewerPassword)
  await bootstrapSyntheticCourses(payload, learner.id, process.env.PAYLOAD_MEDIA_DIR as string)
  console.log('Staging bootstrap ready: synthetic document and video courses and pre-created roles.')
} catch (error) {
  console.error('Staging bootstrap failed; HTTP listener will not start.', error instanceof Error ? error.name : 'Error')
  process.exitCode = 1
} finally {
  if (payload) {
    const pool = payload.db.pool
    await payload.destroy()
    await pool.end()
  }
}
