'use strict'
// Local screenshot completeness/integrity gate; no network, writes only its report.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {createHash} = require('node:crypto')
const out = process.env.TASK114_SHOTS
assert.ok(out && path.isAbsolute(out), 'Absolute owned screenshot directory required')
const manifest = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'))
const labels = ['form-empty', 'form-error', 'form-success', 'price-0', 'price-1', 'price-2', 'course-card', 'course-page', 'course-price-0', 'course-price-1']
assert.equal(manifest.cells.length, 40)
assert.equal(manifest.confirmationMetrics.length, 4)
assert.equal(manifest.catalogCells.length, 4)
const files = []
for (const width of [390, 1280]) for (const theme of ['light', 'dark']) {
  const catalog = manifest.catalogCells.filter(cell => cell.width === width && cell.theme === theme)
  assert.equal(catalog.length, 1)
  assert.deepEqual(catalog[0].courses, ['masa-banishima', 'chronic-dehydration'])
  assert.equal(catalog[0].masaPendingDate, false)
  assert.equal(catalog[0].waterPendingDate, true)
  assert.equal(catalog[0].masaHref, '/courses/masa-banishima/waitlist')
  const metrics = manifest.confirmationMetrics.filter(cell => cell.width === width && cell.theme === theme)
  assert.equal(metrics.length, 1)
  assert.equal(metrics[0].fontSize, metrics[0].introTypography.fontSize)
  assert.equal(metrics[0].fontWeight, metrics[0].introTypography.fontWeight)
  for (const label of labels) {
    const cells = manifest.cells.filter(cell => cell.width === width && cell.theme === theme && cell.label === label)
    assert.equal(cells.length, 1, `${label}-${width}-${theme} coverage`)
    const cell = cells[0]
    assert.equal(cell.overflow, false)
    assert.equal(cell.rtl, 'rtl')
    assert.equal(cell.fonts, 'loaded')
    assert.equal(cell.height, width === 390 ? 844 : 900)
    assert.equal(cell.file, `${label}-${width}-${theme}.png`)
    const bytes = fs.readFileSync(path.join(out, cell.file))
    assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
    assert.equal(bytes.toString('ascii', 12, 16), 'IHDR')
    assert.equal(bytes.readUInt32BE(16), width)
    assert.ok(bytes.readUInt32BE(20) >= cell.height)
    files.push({file: cell.file, width, height: bytes.readUInt32BE(20), sha256: createHash('sha256').update(bytes).digest('hex')})
  }
}
for (const key of ['enrollments', 'email_sends', 'email_test_sends', 'domain_events', 'webhook_inbox', 'payments']) assert.equal(manifest.unchangedCounts[key], 0)
fs.writeFileSync(path.join(out, 'gate.json'), JSON.stringify({passed: true, screenshotCount: files.length, confirmationCells: 4, files}, null, 2))
console.log('PASS screenshot gate: 40 PNGs, complete 390/1280 light/dark RTL matrix, body typography parity, zero sends/payments')
