import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'

const require = createRequire(import.meta.url)
const { chromiumLaunchOptions } = require('../ops/qa/browser-launch.cjs')

test('QA Chromium options preserve headless/shared-memory settings and deterministic full raster', () => {
  assert.deepEqual(chromiumLaunchOptions(), {
    headless: true,
    args: ['--disable-dev-shm-usage', '--disable-partial-raster'],
  })
})

test('launch options and argument arrays are independent for each caller', () => {
  const changed = chromiumLaunchOptions()
  changed.headless = false
  changed.args.length = 0
  changed.args.push('--unrelated-test-flag')
  const next = chromiumLaunchOptions()
  assert.equal(next.headless, true)
  assert.deepEqual(next.args, ['--disable-dev-shm-usage', '--disable-partial-raster'])
  assert.notEqual(changed, next)
  assert.notEqual(changed.args, next.args)
})

test('production runner launches Chromium through the shared configuration', () => {
  const source = readFileSync(new URL('../ops/qa/post-deploy-qa.cjs', import.meta.url), 'utf8')
  assert.match(source, /const \{ chromiumLaunchOptions \} = require\('\.\/browser-launch\.cjs'\)/)
  assert.match(source, /await chromium\.launch\(chromiumLaunchOptions\(\)\)/)
  assert.equal((source.match(/chromium\.launch\(/g) || []).length, 1)
})
