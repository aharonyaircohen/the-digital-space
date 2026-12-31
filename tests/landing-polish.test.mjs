import {journeySource} from './journey-source.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync, statSync } from 'node:fs'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')

const page = journeySource()
const experience = read('../app/(landing)/courses/masa-banishima/_components/experience.tsx')
const designCss = read('../public/courses/masa-banishima/design.css')
const tokensCss = read('../app/tokens.css')

const heroStart = page.indexOf('className="hero"')
const heroEnd = page.indexOf('</section>', heroStart)
const hero = page.slice(heroStart, heroEnd)

function fontFaceFor(css, family, url) {
  const match = css.match(new RegExp(`@font-face\\{font-family:${family};[^}]*${url}[^}]*\\}`))
  return match?.[0] ?? ''
}

function unicodeRanges(face) {
  const match = face.match(/unicode-range:([^;}]+)/)
  if (!match) return []
  return match[1].split(',').map((part) => {
    const [start, end] = part.trim().replace(/^U\+/i, '').split('-')
    return [Number.parseInt(start, 16), Number.parseInt(end ?? start, 16)]
  })
}

function covers(face, character) {
  const codePoint = character.codePointAt(0)
  return unicodeRanges(face).some(([start, end]) => codePoint >= start && codePoint <= end)
}

test('hero has one solid primary save-spot and one ghost details CTA', () => {
  const details = '<a className="button secondary" href="#details">לפרטי האתגר <span aria-hidden="true">↙</span></a>'
  const shortDetails = details.replace('href="#details"', 'href="#journey"')
  const saveSpot = '<a className="button primary save-spot" href="/courses/masa-banishima/consent">שמרו לי מקום <span aria-hidden="true">↗</span></a>'

  assert.ok(hero.includes(shortDetails), 'Short hero details CTA targets the process section')
  assert.ok(hero.includes(details), 'Hero details CTA should be the ghost secondary button')
  assert.ok(
    hero.includes(`<span className="save-spot-with-price">${saveSpot}<span className="cta-price">{landingPriceLabel}</span></span>`),
    'Hero save-spot CTA should stay primary and keep the shared price label',
  )
  // The two screening branches render one primary CTA each; rendered counts
  // remain covered by the registration and screening flow tests.
  assert.equal((hero.match(/className="button primary\b/g) ?? []).length, 3, 'Open screening/consent and interest each retain their primary action')
  assert.equal((hero.match(/className="button secondary\b/g) ?? []).length, 4, 'Interest and non-interest branches retain one details action per flag state')
  assert.ok(hero.includes('לפרטי האתגר'), 'Details CTA label should stay unchanged')
  assert.ok(hero.includes('שמרו לי מקום'), 'Save-spot CTA label should stay unchanged')
})

test('Latin and digit font faces cover headings and body without an Arial first fallback', () => {
  for (const [css, name] of [[designCss, 'design.css'], [tokensCss, 'tokens.css']]) {
    for (const [family, file] of [
      ['JourneySerif', 'journey-serif-latin.woff2'],
      ['JourneySans', 'journey-sans-latin.woff2'],
    ]) {
      const face = fontFaceFor(css, family, file)
      assert.ok(face, `${name} should include the self-hosted ${file} face`)
      assert.match(face, /font-display:swap/, `${name} ${file} should swap while loading`)
      for (const character of ['A', 'a', '0', '6', '.', '₪']) {
        assert.ok(covers(face, character), `${name} ${file} should cover ${JSON.stringify(character)}`)
      }
    }
  }

  const headingStack = designCss.match(/--heading:([^;}]+)/)?.[1] ?? ''
  assert.equal(headingStack, 'var(--font-heading)', 'landing headings consume the shared JourneySerif stack')
  assert.doesNotMatch(headingStack, /Arial/i, 'design.css heading stack should not fall back to Arial')

  const tokenHeadingStack = tokensCss.match(/--font-heading:([^;}]+)/)?.[1] ?? ''
  assert.match(tokenHeadingStack, /JourneySerif/, 'tokens.css headings should use JourneySerif')
  assert.doesNotMatch(tokenHeadingStack, /Arial/i, 'tokens.css heading stack should not fall back to Arial')

  const bodyStack = designCss.match(/--text:([^;}]+)/)?.[1] ?? ''
  assert.equal(bodyStack, 'var(--font-body)', 'landing body consumes the shared JourneySans stack')
  assert.doesNotMatch(bodyStack, /Arial/i, 'design.css body stack should not fall back to Arial first')

  const tokenBodyStack = tokensCss.match(/--font-body:([^;}]+)/)?.[1] ?? ''
  assert.match(tokenBodyStack, /JourneySans/, 'tokens.css body text should use JourneySans')
  assert.doesNotMatch(tokenBodyStack, /Arial/i, 'tokens.css body stack should not fall back to Arial first')

  for (const file of ['journey-serif-latin.woff2', 'journey-sans-latin.woff2']) {
    const size = statSync(new URL(`../public/courses/masa-banishima/fonts/${file}`, import.meta.url)).size
    assert.ok(size > 0 && size < 80 * 1024, `${file} should stay a small subset (${size} bytes)`)
  }
})

test('header shrinks and blurs on scroll without shifting the in-flow content', () => {
  const scrolled = designCss.match(/\.mast\.is-scrolled\{[^}]*\}/)?.[0] ?? ''
  assert.match(scrolled, /min-height:var\(--header-h-shrunk\)/, 'scrolled mast should use the shrunk header token')
  assert.match(scrolled, /-webkit-backdrop-filter:blur\(/, 'scrolled mast should blur on WebKit')
  assert.match(scrolled, /backdrop-filter:blur\(/, 'scrolled mast should blur')
  assert.match(
    scrolled,
    /margin-block-end:calc\(var\(--header-h\) - var\(--header-h-shrunk\)\)/,
    'scrolled mast should reserve the removed height so content does not shift',
  )
  assert.match(designCss, /\.mast-inner\{[^}]*min-height:calc\(var\(--header-h\) - 1px\)/, 'full mast should use the header token')

  assert.match(experience, /classList\.toggle\('is-scrolled',\s*window\.scrollY\s*>\s*8\)/, 'scroll state should toggle on header.mast')
  assert.match(experience, /addEventListener\('scroll', onScroll, \{ passive: true \}\)/, 'scroll tracking should stay passive')
})

test('reduced motion keeps reveal content visible and turns the reveal animation off', () => {
  const reduceStart = designCss.indexOf('@media(prefers-reduced-motion:reduce)')
  assert.ok(reduceStart !== -1, 'design.css should have a reduced-motion block')
  const reduce = designCss.slice(reduceStart)
  assert.match(
    reduce,
    /\[data-reveal\][^{]*\{[^}]*opacity:1!important[^}]*animation:none!important/,
    'reduced motion should force reveal content visible with no animation',
  )
  assert.match(experience, /'IntersectionObserver' in window && !reduced\.matches/, 'reveal observer should not run under reduced motion')
})

test('section eyebrows use the shared eyebrow type token', () => {
  assert.match(designCss, /\.label\{[^}]*font-size:var\(--fs-eyebrow\)/, '.label should use --fs-eyebrow')
})
