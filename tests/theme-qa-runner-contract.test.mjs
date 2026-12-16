import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const q2t = require('../ops/qa/q2-theme-toggle.cjs')
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const source = (relative) => readFileSync(join(repoRoot, relative), 'utf8')

test('QA runner uses shared menu-aware theme helper (not removed native select)', () => {
  const runnerSource = source('ops/qa/post-deploy-qa.cjs')
  assert.match(runnerSource, /require\('\.\/theme-icon-only\.cjs'\)/)
  for (const method of ['waitForThemeReady', 'readThemeSnapshot', 'clickMode']) assert.ok(runnerSource.includes(method), method)
  const helperSource = source('ops/qa/theme-icon-only.cjs')
  assert.match(helperSource, /aria-label="ערכת צבעים"/); assert.match(helperSource, /menuitemradio/); assert.match(helperSource, /data-theme-mode/)
  assert.match(helperSource, /tdspace-preview-theme/)
  assert.doesNotMatch(runnerSource, /selectOption\('select\[aria-label="ערכת צבעים"\]'/)
  assert.doesNotMatch(runnerSource, /waitForSelector\('select\[aria-label="ערכת צבעים"\]'/)
})

test('theme-toggle case is exported with the scoped runner surface', () => {
  assert.equal(q2t.Q2T_MODE, 'theme-toggle')
  assert.equal(q2t.Q2T_PAINT_MAX_SAMPLES, 1200)
  assert.equal(q2t.Q2T_STAGING_ORIGIN, 'https://course-hub-private-preview.onrender.com')
  for (const name of [
    'Q2T_allowedOrigin', 'Q2T_isAllowedRequest', 'Q2T_isForbiddenPath',
    'Q2T_expectedAfterKey', 'Q2T_evaluateSnapshot', 'Q2T_evaluateStored',
    'Q2T_evaluateFocus', 'Q2T_evaluatePaint', 'Q2T_contrastRatio', 'Q2T_parseRgba',
    'Q2T_probeFrameEvidence', 'Q2T_probeThemeHydrated', 'Q2T_stopPaintCapture',
    'Q2T_runThemeToggleCase',
  ]) {
    assert.equal(typeof q2t[name], 'function', `${name} is a function`)
  }
})

test('runner registration is scoped, runs before unrelated cases, and isolated mode exits early', () => {
  const runner = source('ops/qa/post-deploy-qa.cjs')
  const importAt = runner.indexOf("const { Q2T_MODE, Q2T_runThemeToggleCase } = require('./q2-theme-toggle.cjs')")
  const getEnvAt = runner.indexOf('function getEnv(name)')
  assert.ok(importAt >= 0 && importAt < getEnvAt, 'helper imported before getEnv')

  const registrationAt = runner.indexOf('// ----- Q2 theme-toggle (MODE=theme-toggle) scoped registration -----')
  const registrationEndAt = runner.indexOf('// ----- end Q2 theme-toggle registration -----')
  const lessonNamesAt = runner.indexOf('// ----- Q2 lesson names (delimited) -----')
  const signedOutAt = runner.indexOf('// ----- Signed-out checks -----')
  const signedInAt = runner.indexOf('// ----- Signed-in checks:')
  assert.ok(registrationAt >= 0 && registrationAt < registrationEndAt, 'registration block present')
  assert.ok(registrationEndAt < lessonNamesAt, 'registration precedes lesson-names')
  assert.ok(registrationEndAt < signedOutAt && registrationEndAt < signedInAt,
    'registration precedes signed-out/signed-in cases')

  const block = runner.slice(registrationAt, registrationEndAt)
  assert.match(block, /q2tOnly === Q2T_MODE \|\| q2tModeName === Q2T_MODE/, 'MODE or Q2_ONLY requests isolated mode')
  assert.match(block, /\(\!q2tOnly && \!q2tModeName\) \|\| q2tIsolated/, 'normal flow runs it, other isolated modes skip')
  assert.match(block, /Q2T_runThemeToggleCase\(\{[\s\S]*isolated: q2tIsolated/)
  assert.doesNotMatch(block, /Q2T_runThemeToggleCase\(\{[^}]*\bscreenshot\b/,
    'theme-toggle case receives no unmasked screenshot callback')
  assert.match(block, /await browser\.close\(\)/)
  assert.match(block, /writeOutputs\(\{[\s\S]*q2Only: Q2T_MODE/)
  assert.match(block, /process\.exitCode = q2tPassed \? 0 : 2/)
  assert.match(block, /\n\s*return\n/, 'isolated mode returns before unrelated cases')

  const isolatedReturnAt = block.indexOf('process.exitCode = q2tPassed ? 0 : 2')
  assert.ok(isolatedReturnAt >= 0 && isolatedReturnAt < block.length, 'isolated exit is inside the scoped block')
  assert.doesNotMatch(block, /runQ2LessonNames|runPreviewDrafts|runVisualBaselineCase/,
    'isolated block does not invoke unrelated cases')
})

test('theme-toggle helper enforces staging/loopback origin, read-only routes and both widths', () => {
  const helperSource = source('ops/qa/q2-theme-toggle.cjs')
  for (const snippet of [
    'https://course-hub-private-preview.onrender.com',
    "serviceWorkers: 'block'",
    '{ width: 390, height: 844 }',
    '{ width: 1280, height: 800 }',
    '17530|17532|2',
    'route.abort()',
    'page.emulateMedia',
    "activateByKey('Enter'",
    "activateByKey('Space'",
    "'Shift+Tab'",
    'Q2T_shotName',
    'waitForThemeReady',
    'readThemeSnapshot',
    'assertSnapshot',
    'clickMode',
    'captureMaskedScreenshot',
    "require('./visual-baseline-masking.cjs')",
    'Q2T_probeFrameEvidence',
    'Q2T_probeThemeHydrated',
    'assertPaintThroughHydration',
    'Q2T_stopPaintCapture',
    'paint-capture-truncated',
    "finalPhase: 'hydrated'",
    "finalPhase: 'final'",
    'writeFileSync',
  ]) {
    assert.ok(helperSource.includes(snippet), `helper contract missing: ${snippet}`)
  }
  // The confirmed-hydration paint helper is applied to every claimed normal
  // document: fresh default, landing, login return, main reload, legacy
  // initial and legacy reload (behavioural per-document proof lives in the
  // mocked lifecycle suite; this count only guards against a dropped call).
  assert.equal(helperSource.split('assertPaintThroughHydration(page,').length - 1, 6,
    'paint-through-hydration helper used on all six claimed normal documents')

  assert.match(helperSource, /finally \{[\s\S]*for \(const ctx of contexts\) await ctx\.close\(\)/,
    'contexts close in finally')
  assert.match(helperSource, /if \(page\) await page\.close\(\)/, 'pages close per context')

  // Signed-out only: no credential use, no form interaction in this module.
  assert.doesNotMatch(helperSource, /\.fill\(/, 'never fills a form')
  assert.doesNotMatch(helperSource, /TEST_USER_EMAIL|TEST_USER_PASSWORD|HEALTH_TOKEN/,
    'never consumes runner credentials')
  assert.doesNotMatch(helperSource, /9222|9223/, 'never uses shared debug ports')
  assert.doesNotMatch(helperSource, /carrier|fetch\(|https?\.request/,
    'no direct network calls from the case module')

  // Screenshots: masked bytes only, via the shared masking helper. No direct
  // page screenshot with a path, and no runner screenshot callback invocation.
  assert.doesNotMatch(helperSource, /\.screenshot\(/, 'never screenshots directly')
  assert.doesNotMatch(helperSource, /screenshot\(page,\s*filePath\)/,
    'never persists through the unmasked runner callback')
  assert.ok(helperSource.includes("Q2T_fail('screenshot-masking')"),
    'masking failures fail closed with a typed reason')
})

test('README and theme docs document the isolated mode and install list', () => {
  const readme = source('ops/qa/README.md')
  assert.ok(readme.includes('MODE=theme-toggle'))
  assert.ok(readme.includes('Q2_ONLY=theme-toggle'))
  assert.ok(readme.includes('q2-theme-toggle.cjs'))
  assert.ok(readme.includes('captureMaskedScreenshot'), 'README documents masked screenshots')

  const docs = source('docs/theme.md')
  assert.ok(docs.includes('MODE=theme-toggle'))
  assert.ok(docs.includes('Q2_ONLY=theme-toggle'))
  assert.ok(docs.includes('q2-theme-toggle.cjs'))
  assert.ok(docs.includes('captureMaskedScreenshot'), 'theme docs document masked screenshots')
})

test('mocked QA suite in ops/qa passes when invoked by this CI-discovered test', () => {
  const suite = join(repoRoot, 'ops/qa/q2-theme-toggle.test.cjs')
  let output = ''
  try {
    const childEnv = { ...process.env }
    delete childEnv.NODE_TEST_CONTEXT
    output = execFileSync(process.execPath, ['--test', suite], {
      encoding: 'utf8',
      timeout: 120000,
      cwd: repoRoot,
      env: childEnv,
    })
  } catch (err) {
    const tail = `${err.stdout || ''}${err.stderr || ''}`.slice(-4000)
    assert.fail(`ops/qa/q2-theme-toggle.test.cjs failed:\n${tail}`)
  }
  assert.ok(output.length >= 0)
})
