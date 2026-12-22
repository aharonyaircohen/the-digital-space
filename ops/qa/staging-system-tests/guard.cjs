'use strict'
const STAGING_ORIGIN = 'https://course-hub-private-preview.onrender.com'
const TARGET_ERROR = 'Staging target refused.'
function validateTarget(value) {
  if (value !== STAGING_ORIGIN && value !== STAGING_ORIGIN + '/') throw new Error(TARGET_ERROR)
  return STAGING_ORIGIN
}
module.exports = { STAGING_ORIGIN, TARGET_ERROR, validateTarget }
