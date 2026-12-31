'use strict'
// Closed vocabulary only: never serialize browser/transport messages or URLs.
const steps = new Set([
  'enrollment-lifecycle', 'prerequisites', 'setup', 'legacy-redirects',
  'enroll-capture', 'google-attempt', 'google-callback', 'identity-binding',
  'enrollment-row', 'side-effect-audit', 'lesson-discovery', 'learn-capture',
  'first-lesson', 'later-lesson', 'repeat-enrollment', 'repeat-auth', 'persistence',
])
const reasons = new Set([
  'enrollment-origin-refused', 'enrollment-prerequisites-missing', 'enrollment-options-invalid',
  'staging-gate-refused', 'admin-login', 'collection-transport', 'collection-count-or-pagination',
  'session-not-fresh', 'legacy-not-308', 'entry-unavailable', 'capture-response', 'capture-theme',
  'capture-file', 'session-identity', 'rtl-missing', 'horizontal-overflow', 'authorize-missing',
  'state-invalid', 'callback-return', 'identity-mismatch', 'identity-binding', 'enrollment-status',
  'enrollment-row', 'later-lesson-missing', 'first-video-missing', 'lesson-view', 'progress-save',
  'repeat-redirect', 'repeat-row-changed', 'journey-incomplete', 'enrollment-browser-failed',
  'lesson-view-timeout', 'progress-response-timeout', 'lesson-navigation-timeout',
  'completion-control-timeout', 'completion-persistence-timeout',
  'video-activation-timeout', 'video-player-timeout', 'video-player-invalid', 'video-player-missing',
  'first-video-selection-timeout', 'initial-view-observation-timeout', 'canonical-url-timeout',
  'browser-timeout', 'enrollment-result-invalid', 'enrollment-lifecycle-exception',
])
function sanitizeDiagnostic(value) {
  return {
    step: steps.has(value?.step) ? value.step : 'enrollment-lifecycle',
    reason: reasons.has(value?.reason) ? value.reason : 'enrollment-browser-failed',
  }
}
function fromError(step, error) {
  return sanitizeDiagnostic({step, reason: reasons.has(error?.message) ? error.message
    : error?.name === 'TimeoutError' ? 'browser-timeout' : 'enrollment-browser-failed'})
}
module.exports = {sanitizeDiagnostic, fromError}
