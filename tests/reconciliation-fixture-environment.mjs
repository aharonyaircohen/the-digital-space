/** Refuse connection overrides before importing Payload or touching fixture DDL. */
export function assertReconciliationFixtureEnvironment(env = process.env) {
  let database
  try { database = new URL(env.DATABASE_URL || '') }
  catch { throw new Error('Owned disposable reconciliation proof only') }
  if (!['postgres:', 'postgresql:'].includes(database.protocol)
    || database.hostname !== '127.0.0.1' || database.port !== '55473'
    || database.username !== 'cms_phase2' || database.pathname !== '/course_hub_private_preview_db_20261225'
    || database.search || database.hash || !env.TMPDIR?.includes('/cms-phase2-proof')
    || env.EMAIL_SENDING_ENABLED !== 'false') {
    throw new Error('Owned disposable reconciliation proof only')
  }
  return database
}
