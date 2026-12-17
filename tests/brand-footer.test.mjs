import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {brandLinks} from '../site/brand-links.ts'
test('minimal brand footer uses the four requested destinations with Hebrew accessible names', () => {
  assert.equal(brandLinks.length, 4)
  assert.deepEqual(brandLinks.map(l => l.icon), ['instagram', 'facebook', 'email', 'whatsapp'])
  assert.equal(brandLinks[0].href, 'https://instagram.com/aharonyaircoh')
  assert.equal(brandLinks[1].href, 'https://www.facebook.com/profile.php?id=100069604805109')
  assert.equal(brandLinks[2].href, 'mailto:' + ['aharon.yair.cohen', 'gmail.com'].join('@'))
  assert.equal(brandLinks[3].href, 'https://wa.me/+972502171468')
  for (const l of brandLinks) assert.match(l.label, /[\u0590-\u05ff]/)
  const component = readFileSync(new URL('../site/brand-footer.tsx', import.meta.url), 'utf8')
  assert.match(component, /aria-label=\{link.label\}/)
  assert.match(component, /aria-hidden="true"/)
  assert.doesNotMatch(component, /card|group|<p(?:\s|>)|<h[1-6]/)
})
