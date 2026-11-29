import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const pages = [
  '../app/(landing)/courses/masa-banishima/page.tsx',
  '../app/(landing)/courses/masa-banishima/consent/page.tsx',
  '../app/(landing)/courses/masa-banishima/welcome/page.tsx',
]

test('the landing, consent and welcome pages move #top off the sticky header', () => {
  for (const path of pages) {
    const markup = read(path)
    assert.match(markup, /<span id="top" aria-hidden="true" \/>/, path)
    assert.doesNotMatch(markup, /<header className="mast" id="top">/, path)
    assert.ok(markup.indexOf('id="top"') < markup.indexOf('<header className="mast"'), path)
  }
})

test('the shared CSS uses a responsive --mast-height and no scroll-padding magic numbers', () => {
  const css = read('../public/courses/masa-banishima/design.css')
  assert.match(css, /--mast-height:76px/)
  assert.match(css, /@media\(max-width:620px\)\{:root\{--mast-height:100px\}/)
  assert.match(css, /#main,#practice,#journey,#faq,#details,#intro-evening,#previous-challenge,#consent-form\{scroll-margin-top:var\(--mast-height\)\}/)
  assert.match(css, /#top\{[^}]*scroll-margin-top:0\}/)
  assert.doesNotMatch(css, /scroll-padding-top/)
  assert.match(css, /html\{scroll-behavior:smooth\}/)
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)\{html\{scroll-behavior:auto\}/)
})
