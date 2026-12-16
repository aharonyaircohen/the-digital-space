// Runs after forward migrations and before the staging HTTP listener.
import type {Payload, SanitizedConfig} from 'payload'
import {isRenderStaging} from './environment'

let payload: Payload | undefined
try {
  if (!isRenderStaging() || process.env.RENDER !== 'true') throw new Error('Render staging only')
  const {getPayload} = await import('payload')
  const {default: config} = await import('../payload.config')
  const {seedSite} = await import('../site/seed')
  const loaded = await config
  // Keep DB details/content out of deployment logs, including failure paths.
  const logger = {destination: {write() {}}, options: {level: 'silent'}} as unknown as SanitizedConfig['logger']
  payload = await getPayload({config: {...loaded, logger}, disableOnInit: true})
  await seedSite(payload)
  console.log('[site-seed] insert-if-missing complete')
} catch {
  console.error('[site-seed] failed; HTTP listener will not start')
  process.exitCode = 1
} finally {
  if (payload) {
    const pool = payload.db.pool
    await payload.destroy()
    await pool.end()
  }
}
