import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { inlineParts, manualBlocks } from '../content/manual-system.ts'

const source = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')

test('home is a public portal using the shared frame and navigation', () => {
  const page = source('app/(learner)/page.tsx')
  assert.match(page, /<PortalFrame publicPreview/)
  assert.doesNotMatch(page, /readLearnerAuth|redirect\(/)
  const nav = source('app/(learner)/_components/site-nav.tsx')
  for (const href of ['/courses/masa-banishima', '/water', '/systems']) assert.ok(nav.includes(href))
})

test('manual parser preserves all source text and product URLs', () => {
  const doc = JSON.parse(source('content/manual-ro-vortex.json')).markdown
  const lines = doc.trim().split(/\n+/).map(line => line.replace(/^#{1,2} |^- |^\d+\. /g, ''))
  assert.deepEqual(manualBlocks.flatMap(block => block.items), lines)
  const links = manualBlocks.flatMap(block => block.items.flatMap(inlineParts)).filter(part => part.href)
  assert.equal(links.length, 9)
  assert.deepEqual(links.map(part => part.href), [...doc.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)].map(match => match[1]))
  assert.deepEqual(inlineParts('מים ללא קישור'), [{ text: 'מים ללא קישור', href: undefined }])
})
