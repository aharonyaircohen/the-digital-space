'use strict'
function credentialsFromEnv(env) {
  const credentials = Object.fromEntries(['gate', 'learner', 'admin'].map(role => [
    role + 'Password', env['STAGING_' + role.toUpperCase() + '_PASSWORD'] ?? env.WEB_APPS_PASSWORD,
  ]))
  if (Object.values(credentials).some(value => typeof value !== 'string' || !value.trim())) {
    throw new Error('Required staging password missing.')
  }
  return credentials
}
module.exports = { credentialsFromEnv }
