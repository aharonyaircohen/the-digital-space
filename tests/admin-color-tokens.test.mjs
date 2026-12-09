import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { compile } from 'stylis'
import { componentFiles, rawComponentColors } from './component-color-ratchet.mjs'

const read = (file) => readFileSync(new URL('../' + file, import.meta.url), 'utf8')
const directory = 'app/(payload)/admin/_components'
// Independently transcribed from 3c86fa0's 24 source paints, in source order.
// This reference must not derive its expectations from the new token owner.
const base = {
  'copy-email-set': ['#ddd', '#ddd'],
  'course-email-preview': ['#a4001d', '#666', '#ddd', '#f6f4fb', '#ddd', '#fff'],
  'email-job-heartbeat': ['#a4001d', '#fdecef', '#7a0016', '#a4001d', '#fdecef', '#7a0016'],
  'email-preview': ['#666', '#666', '#666', '#8a5a00', '#a33', '#ddd', '#fff'],
  'grow-admin': ['#9a6700'],
  'learner-suppression': ['#ddd'],
  'unpaid-consents': ['#ddd'],
}

test('all custom admin components have an empty raw-color allowance', () => {
  for (const file of componentFiles(directory))
    assert.deepEqual(rawComponentColors(read(file)), [], file)
})

test('admin owner preserves all 24 independent base values in either Payload theme', () => {
  const css = read('app/(payload)/admin/admin-color-tokens.css')
  const rules = compile(css).filter((node) => node.type === 'rule')
  assert.equal(rules.length, 1, 'one scoped owner with no duplicated theme literals')
  assert.deepEqual(rules[0].props, ['html[data-theme="light"]', 'html[data-theme="dark"]'])
  const declarations = rules[0].children.filter((node) => node.type === 'decl')
  assert.ok(
    declarations.every((node) => node.props.startsWith('--admin-')),
    'only admin custom properties',
  )
  const tokens = Object.fromEntries(declarations.map((node) => [node.props, node.children]))
  assert.equal(
    new Set(Object.values(tokens)).size,
    declarations.length,
    'no duplicate literal definitions',
  )
  let count = 0
  for (const [file, expected] of Object.entries(base)) {
    const source = read(`${directory}/${file}.tsx`)
    const resolved = source.replace(/var\((--admin-[\w-]+)\)/g, (_, name) => {
      assert.ok(tokens[name], `undefined token ${name}`)
      return tokens[name]
    })
    const paints = rawComponentColors(resolved).flatMap((value) => value.match(/#[\da-f]+/gi) ?? [])
    assert.deepEqual(paints, expected, file)
    count += paints.length
  }
  assert.equal(count, 24)
  const layout = read('app/(payload)/layout.tsx')
  assert.match(layout, /import '\.\/admin\/admin-color-tokens\.css'/)
  assert.doesNotMatch(layout, /(?:['"/]tokens\.css|design\.css|globals\.css|color-scheme)/)
})
