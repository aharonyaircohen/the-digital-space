// Shared post-migration CMS runner for Render staging and production.
import type {Payload, SanitizedConfig} from 'payload'
import {deploySeedEnvironment} from './seed-environment.ts'
import {UnsafeCmsRuntimeError} from '../cms/runtime-role.ts'

const releaseReasons = new Map([
  ['TASKS76_RELEASE_ENVIRONMENT_UNSAFE', 'unsafe-environment'],
  ['TASKS76_LESSON_POSITIONS_INVALID', 'lesson-positions-invalid'],
  ['TASKS76_COURSE_MISSING_OR_DUPLICATE', 'course-missing-or-duplicate'],
  ['TASKS76_COURSE_TITLE_DRIFT', 'course-title-drift'],
  ['TASKS76_WAITLIST_DUPLICATE', 'waitlist-duplicate'],
  ['TASKS76_WAITLIST_DRIFT', 'waitlist-drift'],
  ['TASKS76_WAITLIST_POLICY_DRIFT', 'waitlist-policy-drift'],
])

let payload: Payload | undefined
let phase = 'authorization'
function fail(error: unknown) {
  // Only application-owned labels cross the logging boundary. Never print an
  // exception message, stack, DB detail, URL, or editor content here.
  const reason = error instanceof UnsafeCmsRuntimeError ? 'unsafe-runtime'
    : error instanceof Error ? releaseReasons.get(error.message) ?? 'unavailable' : 'unavailable'
  console.error(`[site-seed] failed; deployment halted phase=${phase} reason=${reason}`)
  process.exitCode = 1
}
try {
  const mode = deploySeedEnvironment()
  phase = 'payload-import'
  const {getPayload} = await import('payload')
  phase = 'config-import'
  const {default: config} = await import('../payload.config')
  const loaded = await config
  phase = 'seed-import'
  const {seedSite} = await import('../site/seed')
  // Keep DB details/content out of deployment logs, including failure paths.
  const logger = {destination: {write() {}}, options: {level: 'silent'}} as unknown as SanitizedConfig['logger']
  // Staging seeds use the restricted runtime connection and its normal onInit.
  // Production keeps its existing privileged seed contract; no rollout change.
  phase = 'payload-init'
  payload = await getPayload({config: {...loaded, logger}, ...(mode === 'production' ? {disableOnInit: true} : {})})
  let release76Complete = false
  if (mode === 'production') {
    const {assertChronicDehydration76Environment, isChronicDehydration76Complete} = await import('./release-chronic-dehydration-76.ts')
    release76Complete = await isChronicDehydration76Complete(payload.db.pool)
    if (!release76Complete) assertChronicDehydration76Environment()
  }
  phase = 'content-seed'
  await seedSite(payload, 'deploy')
  if (mode === 'production') {
    phase = 'chronic-dehydration-seed'
    const {seedChronicDehydration} = await import('./seed-chronic-dehydration.ts')
    const counts = await seedChronicDehydration(payload, {release76: true})
    phase = 'chronic-dehydration-release'
    const {releaseChronicDehydration76} = await import('./release-chronic-dehydration-76.ts')
    if (!release76Complete) await releaseChronicDehydration76(payload)
    console.log(`[site-seed] chronic-dehydration courses=${counts.courses} lessons=${counts.lessons} enrollments=${counts.enrollments} enrollment=${counts.enrollment}`)
  }
  console.log('[site-seed] insert-if-missing complete')
} catch (error) {
  fail(error)
} finally {
  if (payload) {
    phase = 'cleanup'
    const pool = payload.db.pool
    try { await payload.destroy() } catch (error) { fail(error) }
    try { await pool.end() } catch (error) { fail(error) }
  }
}
