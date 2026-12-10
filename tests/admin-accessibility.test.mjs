import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8')

test('admin accessibility css exists and scopes unauthorized and dashboard create targets', () => {
  const css = read('app/(payload)/admin/admin-accessibility.css')
  assert.match(css, /\.admin-unauthorized a/)
  assert.match(css, /\.admin-unauthorized \.MuiButton-root/)
  assert.match(css, /\/collections\/\*\/create/)
})

test('payload layout imports admin accessibility css', () => {
  const layout = read('app/(payload)/layout.tsx')
  assert.match(layout, /import '\.\/admin\/admin-accessibility\.css'/)
})

test('unauthorized admin page applies admin-unauthorized class', () => {
  const page = read('app/(payload)/admin/[[...segments]]/page.tsx')
  assert.match(page, /className="admin-unauthorized"/)
})

test('admin accessibility QA scripts exist and are not stubs', () => {
  const cjs = read('ops/qa/chi9-admin-accessibility.cjs')
  const sh = read('ops/qa/chi9-admin-accessibility.sh')
  assert.doesNotMatch(cjs, /not implemented/i)
  assert.doesNotMatch(sh, /not implemented/i)
  assert.match(cjs, /\baxe\b/i)
  assert.match(sh, /\baxe\b/i)
})

test('admin accessibility QA runner references 390 and 1280 widths', () => {
  const cjs = read('ops/qa/chi9-admin-accessibility.cjs')
  assert.match(cjs, /\b390\b/)
  assert.match(cjs, /\b1280\b/)
})
