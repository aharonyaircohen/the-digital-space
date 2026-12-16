'use strict'

// External dependencies can leave checks unverified without an application
// failure. Only an explicit, reasoned null-result row gets that third state.
function resultStatus(row) {
  if (row.status === 'external-skip') return row.ok === null && typeof row.detail === 'string' && row.detail.trim() ? 'external-skip' : 'fail'
  return row.ok === true ? 'pass' : 'fail'
}
const isFailure = row => resultStatus(row) === 'fail'
function summarizeResults(results, problems = 0, blocked = 0) {
  const failed = results.filter(isFailure).length
  const externalSkipped = results.filter(row => resultStatus(row) === 'external-skip').length
  const passedCount = results.length - failed - externalSkipped
  const status = failed || problems ? 'fail' : externalSkipped ? 'external-skip' : 'pass'
  return {total: results.length, passedCount, failed, externalSkipped, problems, blocked, status, passed: status === 'pass'}
}
module.exports = {resultStatus, isFailure, summarizeResults}
