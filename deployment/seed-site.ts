// Shared post-migration CMS runner for Render staging and production.
import type {Payload, SanitizedConfig} from 'payload'
import {deploySeedEnvironment} from './seed-environment.ts'

let payload: Payload | undefined
try {
  deploySeedEnvironment()
  const {getPayload} = await import('payload')
  const {default: config} = await import('../payload.config')
  const {seedSite} = await import('../site/seed')
  const loaded = await config
  // Keep DB details/content out of deployment logs, including failure paths.
  const logger = {destination: {write() {}}, options: {level: 'silent'}} as unknown as SanitizedConfig['logger']
  // Seed runs on the restricted runtime connection, so its normal onInit
  // (including assertRestrictedRuntime) must run rather than be disabled.
  payload = await getPayload({config: {...loaded, logger}})
  await seedSite(payload, 'deploy')
  console.log('[site-seed] insert-if-missing complete')
} catch {
  console.error('[site-seed] failed; deployment halted')
  process.exitCode = 1
} finally {
  if (payload) {
    const pool = payload.db.pool
    await payload.destroy()
    await pool.end()
  }
}
