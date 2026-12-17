import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { inlineParts, parseManual, validManualArticle } from '../content/manual-system.ts'

const source = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')

test('home renders CMS content and navigation comes from the DB', () => {
  const page = source('app/(learner)/page.tsx')
  assert.match(page, /<ContentPage path="\/"/)
  assert.match(page, /await readLearnerAuth\(\)/)
  assert.match(page, /signedIn=\{isSignedInLearner\(user\)\}/)
  assert.doesNotMatch(page, /learnerSession|redirect\(/)
  const nav = source('app/(learner)/_components/site-nav.tsx')
  assert.match(nav, /loadSiteMenu\('primary'\)/)
  assert.doesNotMatch(nav, /label:|href: '/)
})

test('manual parser preserves all source text and product URLs', () => {
  const doc = JSON.parse(source('content/manual-ro-vortex.json')).markdown
  const manualBlocks = parseManual(doc)
  const lines = doc.trim().split(/\n+/).map(line => line.replace(/^#{1,2} |^- |^\d+\. /g, ''))
  assert.deepEqual(manualBlocks.flatMap(block => block.items), lines)
  const links = manualBlocks.flatMap(block => block.items.flatMap(inlineParts)).filter(part => part.href)
  assert.equal(links.length, 9)
  assert.deepEqual(links.map(part => part.href), [...doc.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)].map(match => match[1]))
  assert.deepEqual(inlineParts('מים ללא קישור'), [{ text: 'מים ללא קישור', href: undefined }])
})

// The rich CMS menu is a sibling of main; the original portal menu remains inside it.
test('browser navigation gate follows the CMS menu outside main', () => {
  const runner = source('ops/qa/portal-navigation.cjs')
  for (const href of ['/water', '/systems']) {
    assert.ok(runner.includes(`page.locator('.site-public-menu a[href="${href}"]').click()`))
    assert.ok(!runner.includes(`page.locator('main nav a[href="${href}"]').click()`))
  }
  assert.ok(runner.includes(`page.locator('main nav a[href="/courses/masa-banishima"]').click()`))
})

test('CMS manual body validates external links and the route reads published System data', () => {
  const page=source('app/(learner)/systems/manual-ro-vortex/page.tsx')
  assert.ok(page.includes("loadSiteSystem('manual-ro-vortex')"))
  assert.doesNotMatch(page,/manual-ro-vortex\.json/)
  for(const href of ['javascript:alert(1)','data:text/html,test','http://example.invalid','https://user:password@example.invalid']) {
    assert.notEqual(validManualArticle(`[test](${href})`),true)
  }
  assert.equal(validManualArticle('[safe](https://example.invalid/path)'),true)
})

test('System article migration adds only nullable document/version fields',()=>{
 const sql=source('migrations/20261215_210000_system_article.ts').split('export async function down')[0]
 assert.equal((sql.match(/ADD COLUMN/g)||[]).length,2)
 assert.doesNotMatch(sql,/\b(?:UPDATE|DELETE|TRUNCATE|DROP|INSERT)\b/i)
})
