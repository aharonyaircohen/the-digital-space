// Thin entrypoint into the shared existing-HTTP registration lifecycle. The
// gate owns origin/prerequisite validation and the lifecycle itself; this
// runner only supplies a fresh run id and prints the bounded result.
import {createRequire} from 'node:module'
const require = createRequire(import.meta.url)
const {runGoogleRegistrationCheck} = require('../ops/qa/chi9-post-deploy-gate.cjs')
const {QA_ORIGIN, newRunID} = require('../ops/qa/google-registration.cjs')
const result = await runGoogleRegistrationCheck({env: {
  ...process.env, BASE_URL: process.env.QA_ORIGIN || QA_ORIGIN,
  QA_GOOGLE_RUN_ID: process.env.QA_GOOGLE_RUN_ID || newRunID(),
}})
console.log(JSON.stringify(result))
if (!result.ok) process.exitCode = 1
