'use strict'
const {run} = require('./visual-pr-gate.cjs')
const {STAGING_ORIGIN} = require('./visual-baseline.cjs')
const {safeConsole} = require('./log-sanitizer.cjs')

async function main() {
  const common = {email: process.env.VISUAL_LEARNER_EMAIL, password: process.env.VISUAL_LEARNER_PASSWORD}
  // Render preview names may be templated per PR by the repository variable.
  const reference = await run({...common, mode: 'record', origin: STAGING_ORIGIN,
    expectedSha: process.env.VISUAL_BASE_SHA, output: process.env.VISUAL_BASELINE_DIR})
  if (reference.cells.some(cell => !cell.ok)) throw new Error('incomplete-reference')
  const candidate = await run({...common, mode: 'compare', origin: process.env.VISUAL_PR_ORIGIN,
    expectedSha: process.env.VISUAL_HEAD_SHA, baseline: process.env.VISUAL_BASELINE_DIR, output: process.env.VISUAL_OUTPUT_DIR})
  const failed = candidate.cells.filter(cell => !cell.ok)
  for (const cell of failed) safeConsole.error(`${cell.file}: changed=${cell.comparison.changedPixels ?? 'dimensions'} text=${cell.usability.tinyText.length} targets=${cell.usability.tapTargets.length} overflow=${cell.usability.overflow}`)
  if (failed.length) throw new Error('visual-or-usability-regression')
}
main().catch(() => {safeConsole.error('FAIL visual PR gate; inspect the masked manifests. Missing configuration never passes.'); process.exitCode = 1})
