// Thin entrypoint into the same fail-closed fixture/browser/capture lifecycle as the gate.
import {createRequire} from 'node:module'
import path from 'node:path'
const require = createRequire(import.meta.url)
const {runGoogleRegistrationCheck} = require('../ops/qa/chi9-post-deploy-gate.cjs')
const {QA_ORIGIN, newRunID} = require('../ops/qa/google-registration.cjs')
const outDir = process.env.QA_SCREENSHOT_DIR
if (!outDir || !path.isAbsolute(outDir)) throw new Error('absolute evidence directory required')
const result = await runGoogleRegistrationCheck({outDir, env: {
  ...process.env, BASE_URL: process.env.QA_ORIGIN || QA_ORIGIN,
  QA_GOOGLE_RUN_ID: process.env.QA_GOOGLE_RUN_ID || newRunID(),
}})
console.log(JSON.stringify(result))
if (!result.ok) process.exitCode = 1
