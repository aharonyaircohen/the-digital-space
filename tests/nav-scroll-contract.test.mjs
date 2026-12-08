import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const pages = [
  '../app/(landing)/courses/masa-banishima/page.tsx',
  '../app/(landing)/courses/masa-banishima/consent/page.tsx',
  '../app/(landing)/courses/masa-banishima/welcome/page.tsx',
]
const experience = read('../app/(landing)/courses/masa-banishima/_components/experience.tsx')
const landingNav = read('../app/(landing)/courses/masa-banishima/_components/LandingNav.tsx')
const between = (source, start, end) => source.slice(source.indexOf(start), source.indexOf(end))
const goToHash = between(experience, 'const goToHash', '// Intercept clicks')
const onHashClick = between(experience, 'const onHashClick', "document.addEventListener('click'")

test('the landing, consent and welcome pages provide a scroll-only #top off the sticky header', () => {
  for (const path of pages) {
    const markup = read(path)
    assert.match(markup, /<span id="top" \/>/, path)
    assert.doesNotMatch(markup, /id="top"[^>]*tabIndex/, path)
    assert.doesNotMatch(markup, /id="top"[^>]*aria-hidden/, path)
    assert.doesNotMatch(markup, /<header className="mast" id="top">/, path)
    assert.ok(markup.indexOf('id="top"') < markup.indexOf('<header className="mast"') || markup.includes('<LandingNav />'), path)
    // Check that mast header exists either inline or via LandingNav
    const hasMast = markup.includes('className="mast"') || markup.includes('<LandingNav />')
    assert.ok(hasMast, `${path} should have a mast header`)
  }
  // Also check LandingNav component has proper mast structure
  assert.match(landingNav, /<header className="mast">[\s\S]{0,400}?className="brand"/)
})

test('the shared CSS uses a responsive --mast-height and no scroll-padding magic numbers', () => {
  const css = read('../public/courses/masa-banishima/design.css')
  assert.match(css, /--mast-height:76px/)
  assert.match(css, /@media\(max-width:1000px\)\{:root\{--mast-height:76px\}/)
  assert.match(css, /#main,#practice,#journey,#faq,#details,#intro-evening,#previous-challenge,#consent-form,#research,#previous-results\{scroll-margin-top:var\(--mast-height\)\}/)
  assert.match(css, /#top\{[^}]*scroll-margin-top:0\}/)
  assert.doesNotMatch(css, /#top:focus-visible\{outline:none\}/)
  assert.match(css, /:focus-visible\{outline:2px solid var\(--marketing-focus\)/)
  assert.match(read('../app/tokens.css'), /:root\{[^}]*--marketing-focus:#b06a3d;/)
  assert.match(read('../app/tokens.css'), /\[data-light\]\{[^}]*--marketing-focus:#b06a3d;/)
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

test('onHashClick intercepts all same-page hash links', () => {
  assert.match(onHashClick, /closest\('a\[href\^="#"]'\)/, 'must match all hash links')
  assert.match(onHashClick, /event\.preventDefault\(\)/)
  assert.match(onHashClick, /goToHash\(href\)/)
  assert.match(onHashClick, /window\.history\.pushState\(null, '', href\)/)
})

test('keyboard hash clicks focus the target heading, pointer clicks do not', () => {
  assert.match(onHashClick, /event\.detail === 0/, 'non-pointer activation must be detected')
  assert.match(onHashClick, /querySelector\('header\.mast a\.brand'\)/, 'keyboard branch must querySelector brand')
  assert.match(onHashClick, /\.focus\(\{\s*preventScroll:\s*true\s*\}\)/, 'focus must use preventScroll')
  assert.doesNotMatch(onHashClick, /getElementById\(['"]top['"]\)/, 'must not focus #top via getElementById')
  assert.ok(onHashClick.indexOf('.focus(') > onHashClick.indexOf('event.detail === 0'), 'focus must be inside the keyboard branch')
})