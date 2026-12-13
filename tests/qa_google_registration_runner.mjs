// Thin entrypoint for the shared KOD-134 Google registration browser case.
// Run with the existing Playwright installation; never installs or changes /srv/ops/qa.
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import path from 'node:path'

const require = createRequire('/srv/ops/qa/package.json')
const {chromium} = require('playwright')
const {chromiumLaunchOptions} = require('../ops/qa/browser-launch.cjs')
const {QA_ORIGIN, newRunID, runGoogleRegistrationCase} = require('../ops/qa/google-registration.cjs')

const origin = process.env.QA_ORIGIN || QA_ORIGIN
const out = process.env.QA_SCREENSHOT_DIR
assert.ok(out && path.isAbsolute(out), 'QA_SCREENSHOT_DIR must be an absolute job-owned evidence directory')
const runID = process.env.QA_GOOGLE_RUN_ID || newRunID()
const browser = await chromium.launch(chromiumLaunchOptions())
try {
  const result = await runGoogleRegistrationCase({browser, origin, runID, outDir: out, target: 'staging'})
  // Counts only: no identity, address, DOM or page text is printed.
  console.log(JSON.stringify({ok: result.ok, reason: result.reason || null, counts: result.counts || null}))
  if (!result.ok) process.exitCode = 1
} finally { await browser.close() }
