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
