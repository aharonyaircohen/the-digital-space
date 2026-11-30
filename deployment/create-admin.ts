import { getPayload } from 'payload'
import { firstAdminCapability } from '../auth/first-admin'
import { appEnvironment } from '../staging/environment'

if (appEnvironment() !== 'production') throw new Error('create-admin requires APP_ENV=production')

const email = process.env.ADMIN_EMAIL?.trim().toLowerCase()
const password = process.env.ADMIN_PASSWORD
if (!email || email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
  throw new Error('Set ADMIN_EMAIL to a valid email address')
}
if (!password || password.length < 16) throw new Error('Set ADMIN_PASSWORD to at least 16 characters')

const { default: config } = await import('../payload.config')
const payload = await getPayload({ config, disableOnInit: true })
try {
  const connection = await payload.db.pool.connect()
  try {
    // The transaction keeps the advisory lock until the separate Local API write
    // commits. Concurrent invocations then see the new user and refuse.
    await connection.query('BEGIN')
    await connection.query("SET LOCAL lock_timeout = '10s'")
    await connection.query('SELECT pg_advisory_xact_lock(1964994401, 1835627129)')
    const { rows } = await connection.query("SELECT role FROM users ORDER BY (role = 'admin') DESC LIMIT 1")
    if (rows[0]?.role === 'admin') throw new Error('An admin already exists. No users were changed.')
    if (rows.length) throw new Error('First-admin bootstrap requires an empty users table.')
    await payload.create({
      collection: 'users',
      data: { email, password, disabled: false, testUser: false, role: 'admin' },
      context: { firstAdmin: firstAdminCapability },
      overrideAccess: true,
    })
    await connection.query('COMMIT')
    console.log('First Payload admin created.')
  } catch (error) {
    await connection.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    connection.release()
  }
} finally {
  await payload.destroy()
}
