import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const files = ['app/(learner)/_components/course-art.ts', 'app/(learner)/_components/public-course-preview.tsx', 'app/(learner)/learn/preview/_components/synthetic-course-art.tsx', 'app/(learner)/_components/youtube-player.tsx']
const rawColor = /#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{4}|[\da-f]{3})(?![\w-])|\b(?:rgba?|hsla?)\s*\(/gi

test('learner artwork has no raw colors (empty allowlist)', () => {
  for (const file of files) {
    const source = readFileSync(new URL('../' + file, import.meta.url), 'utf8')
    assert.deepEqual(source.match(rawColor) ?? [], [], file)
  }
})

test('artwork literal guard recognizes hex, alpha and functional colors', () => {
  for (const color of ['#abc', '#aabbcc', '#aabbccdd', 'rgb(1 2 3)', 'rgba(1,2,3,.2)', 'hsl(0 1% 2%)', 'hsla(0,1%,2%,.3)']) {
    assert.deepEqual(color.match(rawColor), [color.includes('(') ? color.slice(0, color.indexOf('(') + 1) : color])
  }
  assert.equal('var(--learner-stillness-water) currentColor transparent url(#tds-stillness-sky)'.match(rawColor), null)
})
