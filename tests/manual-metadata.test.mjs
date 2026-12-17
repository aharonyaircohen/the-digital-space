import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'

// Evaluate the route's actual metadata function without loading its UI or database.
const source = readFileSync(new URL('../app/(learner)/systems/manual-ro-vortex/page.tsx', import.meta.url), 'utf8')
const metadataFunction = source.slice(source.indexOf('export async function generateMetadata()'), source.indexOf('\nfunction Inline'))
const metadata = new Function('loadSiteSystem', 'siteOrigin', metadataFunction.replace('export ', '') + '; return generateMetadata')

for (const origin of ['https://gameofcreation.tech', 'https://course-hub-private-preview.onrender.com', 'http://127.0.0.1:8866/']) {
  test('manual canonical uses configured origin ' + origin, async () => {
    const generate = metadata(async slug => {
      assert.equal(slug, 'manual-ro-vortex')
      return {title: 'Manual', description: 'Body', seo: {title: 'SEO title', description: 'SEO description'}}
    }, () => origin)
    const result = await generate()
    assert.equal(result.alternates.canonical, new URL('/systems/manual-ro-vortex', origin).href)
    assert.equal(result.title, 'SEO title')
    assert.equal(result.description, 'SEO description')
  })
}

test('manual metadata preserves document fallbacks', async () => {
  const result = await metadata(async () => ({title: 'Manual', description: 'Body'}), () => 'https://example.invalid')()
  assert.equal(result.title, 'Manual')
  assert.equal(result.description, 'Body')
})
