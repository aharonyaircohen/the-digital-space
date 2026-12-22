'use strict'
// A real learner page automatically attempts a view write on lesson hydration.
// Keep that request blocked; only its exact browser abort diagnostic is expected.
function recordDenial(state, request) {
  state.denied++
  try {
    if (state.readScope === 'learner' && request?.method() === 'POST' && request.url() === state.origin + '/api/progress-action') {
      const body = request.postDataJSON()
      if (body?.courseId === 4 && Number.isSafeInteger(body.lessonId) && body.lessonId > 0 && body.action === 'view' &&
          Object.keys(body).every(key => ['courseId', 'lessonId', 'action'].includes(key))) {
        state.expectedDenied++
        state.expectedAbortURLs.add(request.url())
        return
      }
    }
  } catch { /* Malformed or unavailable request data is an unexpected denial. */ }
  state.errors = true
}
function recordConsole(state, message) {
  if (message.type() !== 'error') return
  if (state.initialGate && !state.gateConsoleSeen && /^Failed to load resource: the server responded with a status of 401 \(Unauthorized\)$/.test(message.text())) {
    state.gateConsoleSeen = true
    return
  }
  if (state.expectedAbortURLs.has(message.location().url) && message.text() === 'Failed to load resource: net::ERR_FAILED') return
  state.errors = true
}
module.exports = { recordDenial, recordConsole }
