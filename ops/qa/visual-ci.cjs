'use strict'
const {run, originFor} = require('./visual-pr-gate.cjs')
const {STAGING_ORIGIN} = require('./visual-baseline.cjs')
const {safeConsole} = require('./log-sanitizer.cjs')

async function main({runCapture = run, env = process.env} = {}) {
  // Validate both deployments before the reference capture can send a QA login.
  originFor('compare', env.VISUAL_PR_ORIGIN)
  for (const key of ['VISUAL_BASE_SHA', 'VISUAL_HEAD_SHA']) {
    if (!/^[a-f0-9]{40}$/.test(env[key] || '')) throw new Error('expected-build-sha-required')
  }
  for (const key of ['VISUAL_LEARNER_EMAIL', 'VISUAL_LEARNER_PASSWORD', 'VISUAL_BASELINE_DIR', 'VISUAL_OUTPUT_DIR']) {
    if (!env[key]) throw new Error('visual-configuration-required')
  }
  const common = {email: env.VISUAL_LEARNER_EMAIL, password: env.VISUAL_LEARNER_PASSWORD}
  // Render preview names may be templated per PR by the repository variable.
  const reference = await runCapture({...common, mode: 'record', origin: STAGING_ORIGIN,
    expectedSha: env.VISUAL_BASE_SHA, output: env.VISUAL_BASELINE_DIR})
  if (reference.cells.some(cell => !cell.ok)) throw new Error('incomplete-reference')
  const candidate = await runCapture({...common, mode: 'compare', origin: env.VISUAL_PR_ORIGIN,
    expectedSha: env.VISUAL_HEAD_SHA, baseline: env.VISUAL_BASELINE_DIR, output: env.VISUAL_OUTPUT_DIR})
  const failed = candidate.cells.filter(cell => !cell.ok)
  for (const cell of failed) safeConsole.error(`${cell.file}: changed=${cell.comparison.changedPixels ?? 'dimensions'} text=${cell.usability.tinyText.length} targets=${cell.usability.tapTargets.length} overflow=${cell.usability.overflow}`)
  if (failed.length) throw new Error('visual-or-usability-regression')
}
module.exports = {main}
if (require.main === module) main().catch(() => {safeConsole.error('FAIL visual PR gate; inspect the masked manifests. Missing configuration never passes.'); process.exitCode = 1})
