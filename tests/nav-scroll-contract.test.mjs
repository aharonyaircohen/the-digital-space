import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const pages = [
  '../app/(landing)/courses/masa-banishima/page.tsx',
  '../app/(landing)/courses/masa-banishima/consent/page.tsx',
  '../app/(landing)/courses/masa-banishima/welcome/page.tsx',
]
const experience = read('../app/(landing)/courses/masa-banishima/_components/experience.tsx')
const between = (source, start, end) => source.slice(source.indexOf(start), source.indexOf(end))
const goToHash = between(experience, 'const goToHash', '// Same-hash clicks')
const onTopClick = between(experience, 'const onTopClick', "document.addEventListener('click'")

test('the landing, consent and welcome pages provide a scroll-only #top off the sticky header', () => {
  for (const path of pages) {
    const markup = read(path)
    assert.match(markup, /<span id="top" \/>/, path)
    assert.doesNotMatch(markup, /id="top"[^>]*tabIndex/, path)
    assert.doesNotMatch(markup, /id="top"[^>]*aria-hidden/, path)
    assert.doesNotMatch(markup, /<header className="mast" id="top">/, path)
    assert.ok(markup.indexOf('id="top"') < markup.indexOf('<header className="mast"'), path)
    assert.match(markup, /<header className="mast">[\s\S]{0,400}?className="brand"/, path)
  }
})

test('the shared CSS uses a responsive --mast-height and no scroll-padding magic numbers', () => {
  const css = read('../public/courses/masa-banishima/design.css')
  assert.match(css, /--mast-height:76px/)
  assert.match(css, /@media\(max-width:620px\)\{:root\{--mast-height:100px\}/)
  assert.match(css, /#main,#practice,#journey,#faq,#details,#intro-evening,#previous-challenge,#consent-form,#research\{scroll-margin-top:var\(--mast-height\)\}/)
  assert.match(css, /#top\{[^}]*scroll-margin-top:0\}/)
  assert.doesNotMatch(css, /#top:focus-visible\{outline:none\}/)
  assert.match(css, /:focus-visible\{outline:2px solid #b06a3d/)
  assert.doesNotMatch(css, /scroll-padding-top/)
  assert.match(css, /html\{scroll-behavior:smooth\}/)
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)\{html\{scroll-behavior:auto\}/)
})

test('goToHash decodes fragments inside try/catch and skips malformed hashes', () => {
  assert.match(goToHash, /try\s*\{/, 'fragment decoding must be guarded by try')
  assert.match(goToHash, /decodeURIComponent\(hash\.slice\(1\)\)/)
  assert.ok(goToHash.indexOf('decodeURIComponent') > goToHash.indexOf('try'), 'decode must happen inside try')
  assert.ok(goToHash.indexOf('catch') > goToHash.indexOf('decodeURIComponent'), 'decode must have a catch')
  assert.match(goToHash.slice(goToHash.indexOf('catch')), /catch\s*\{[^}]*\breturn\b/, 'malformed hash must return early')
  assert.ok(goToHash.indexOf('window.scrollTo') > goToHash.indexOf('catch'), 'malformed hash must not scroll to y=0')
  assert.ok(goToHash.indexOf('scrollIntoView') > goToHash.indexOf('catch'), 'malformed hash must not scroll to an id')
})

test('#top clicks push history only on a real hash change', () => {
  assert.match(onTopClick, /if\s*\([^)]*window\.location\.hash[^)]*!==[^)]*['"]#top['"][^)]*\)\s*(?:\{\s*)?window\.history\.pushState\(null,\s*['"]{2},\s*['"]#top['"]\)/)
  assert.doesNotMatch(onTopClick, /history\.replaceState/)
  assert.match(onTopClick, /window\.scrollTo\(\{top: 0, behavior: scrollBehavior\(\)\}\)/)
})

test('keyboard #top clicks focus the header brand, pointer clicks do not', () => {
  assert.match(onTopClick, /event\.detail === 0/, 'non-pointer activation must be detected')
  assert.match(onTopClick, /querySelector\(\s*['"]header\.mast a\.brand['"]\s*\)[\s\S]{0,200}?\.focus\(\{\s*preventScroll:\s*true\s*\}\)/)
  assert.doesNotMatch(onTopClick, /getElementById\(['"]top['"]\)/, '#top must stay a scroll-only anchor')
  assert.ok(onTopClick.indexOf('.focus(') > onTopClick.indexOf('event.detail === 0'), 'focus must be inside the keyboard branch')
  assert.equal((onTopClick.match(/\.focus\(/g) || []).length, 1, 'only the keyboard branch should move focus')
})
