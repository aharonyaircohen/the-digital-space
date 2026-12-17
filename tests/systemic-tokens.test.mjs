import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {literalColorDeclarations} from './color-literal-ratchet.mjs'
const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')

test('brand styles cannot add local colors, arbitrary component radii or typography sizes', () => {
  const tokens = read('app/tokens.css')
  const definitions = new Set([...tokens.matchAll(/(--[\w-]+)\s*:/g)].map(m => m[1]))
  for (const file of ['site/site.css', 'site/articles.css', 'public/courses/masa-banishima/design.css']) {
    const css = read(file)
    assert.deepEqual(literalColorDeclarations(css), {}, file + ' literal colors')
    for (const [, radius] of css.matchAll(/border-radius:([^;}]+)/g)) {
      assert.ok(/^var\(--(?:r-(?:sm|md|lg)|site-radius)\)$/.test(radius) || ['50%', '50% 50% 0 0', '180px 180px 24px 24px', '48% 48% 41% 41%'].includes(radius), file + ': ' + radius)
    }
    for (const [, size] of css.matchAll(/(?<![-\w])font-size:([^;}]+)/g)) assert.ok(/^var\(--fs-[\w-]+\)(?:!important)?$/.test(size) || size === '.52em', file + ': ' + size)
    for (const [, role] of css.matchAll(/var\((--fs-[\w-]+)/g)) assert.ok(definitions.has(role), 'undefined type token ' + role)
  }
  assert.match(tokens, /--r-sm:8px; --r-md:16px; --r-lg:24px; --r-pill:var\(--r-lg\)/)
  assert.match(tokens, /--fs-caption:\.75rem/)
  assert.match(tokens, /--target-min:44px/)
})
