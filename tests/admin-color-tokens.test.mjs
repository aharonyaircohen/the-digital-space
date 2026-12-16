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

const rules = compile(read('app/(payload)/admin/admin-color-tokens.css')).filter(node => node.type === 'rule')
const mapping = selector => Object.fromEntries(rules.find(node => node.props.includes(selector))
  .children.filter(node => node.type === 'decl').map(node => [node.props, node.children]))
const light = mapping('html[data-theme="light"]')
const dark = mapping('html[data-theme="dark"]')
const resolve = (tokens, role) => tokens[role].replace(/var\((--[\w-]+)\)/g, (_, key) => resolve(tokens, key))

test('admin owner preserves all 24 independent light paints and isolated scope', () => {
  assert.deepEqual(rules.map(node => node.props), [
    ['html[data-theme="light"]'], ['html[data-theme="dark"]'],
    ['html[data-theme="dark"] .MuiButton-text.MuiButton-colorPrimary'],
  ])
  assert.equal(Object.keys(light).length, 10)
  assert.ok(Object.keys(light).every(name => name.startsWith('--admin-')))
  let count = 0
  for (const [file, expected] of Object.entries(base)) {
    const source = read(`${directory}/${file}.tsx`)
    const resolved = source.replace(/var\((--admin-[\w-]+)\)/g, (_, name) => {
      assert.ok(light[name], `undefined token ${name}`)
      return light[name]
    })
    const paints = rawComponentColors(resolved).flatMap(value => value.match(/#[\da-f]+/gi) ?? [])
    assert.deepEqual(paints, expected, file)
    count += paints.length
  }
  assert.equal(count, 24)
  const layout = read('app/(payload)/layout.tsx')
  assert.match(layout, /import '\.\/admin\/admin-color-tokens\.css'/)
  assert.doesNotMatch(layout, /(?:['"/]tokens\.css|design\.css|globals\.css|color-scheme)/)
})

function luminance(hex) {
  if (hex.length === 4) hex = '#' + [...hex.slice(1)].map(ch => ch + ch).join('')
  const rgb = hex.slice(1).match(/../g).map(x => parseInt(x, 16) / 255)
    .map(x => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722
}
const contrast = (a, b) => (Math.max(luminance(a), luminance(b)) + 0.05) / (Math.min(luminance(a), luminance(b)) + 0.05)
test('dark admin status text, border and MUI action meet measured contrast roles', () => {
  for (const surface of ['#141414', '#1c1c1c', '#282828']) {
    for (const role of ['--admin-muted', '--admin-error', '--admin-content-error', '--admin-email-warning', '--admin-consent-warning', '--admin-action'])
      assert.ok(contrast(resolve(dark, role), surface) >= 4.5, role + ' on ' + surface)
    assert.ok(contrast(resolve(dark, '--admin-border'), surface) >= 3)
  }
  assert.ok(contrast(resolve(dark, '--admin-alert-ink'), resolve(dark, '--admin-alert-surface')) >= 4.5)
  assert.ok(contrast('#ebebeb', resolve(dark, '--admin-preview-text-surface')) >= 4.5)
  assert.equal(resolve(dark, '--admin-preview-surface'), '#fff', 'HTML email canvas stays white')
  assert.deepEqual(mapping('html[data-theme="dark"] .MuiButton-text.MuiButton-colorPrimary'), {'--variant-textColor':'var(--admin-action)'})
})
