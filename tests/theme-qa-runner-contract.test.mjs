import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const source = readFileSync(new URL('../ops/qa/post-deploy-qa.cjs', import.meta.url), 'utf8')

test('QA runner uses theme radiogroup contract (not removed native select)', () => {
  assert.match(source, /role="radiogroup"/)
  assert.match(source, /aria-label="ערכת צבעים"/)
  assert.match(source, /data-theme-mode/)
  assert.match(source, /tdspace-preview-theme/)
  assert.doesNotMatch(source, /selectOption\('select\[aria-label="ערכת צבעים"\]'/)
  assert.doesNotMatch(source, /waitForSelector\('select\[aria-label="ערכת צבעים"\]'/)
})
