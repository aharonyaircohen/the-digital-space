import {journeySource} from './journey-source.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')

const page = journeySource()
const landingNav = read('../app/(landing)/courses/masa-banishima/_components/LandingNav.tsx')
const designCss = read('../public/courses/masa-banishima/design.css')

// Collect the body of every top-level rule (at-rule blocks such as @media are skipped).
function topLevelRules(css) {
  const rules = []
  let index = 0
  while (index < css.length) {
    const open = css.indexOf('{', index)
    if (open === -1) break
    const selector = css.slice(index, open).trim()
    let depth = 1
    let cursor = open + 1
    while (cursor < css.length && depth > 0) {
      if (css[cursor] === '{') depth++
      else if (css[cursor] === '}') depth--
      cursor++
    }
    if (!selector.startsWith('@')) rules.push({ selector, body: css.slice(open + 1, cursor - 1) })
    index = cursor
  }
  return rules
}

// Collect the body of every `@media(max-width:1000px){...}` block.
function maxWidth1000Blocks(css) {
  const marker = '@media(max-width:1000px){'
  const blocks = []
  let index = css.indexOf(marker)
  while (index !== -1) {
    const start = index + marker.length
    let depth = 1
    let cursor = start
    while (cursor < css.length && depth > 0) {
      if (css[cursor] === '{') depth++
      else if (css[cursor] === '}') depth--
      cursor++
    }
    blocks.push(css.slice(start, cursor - 1))
    index = css.indexOf(marker, cursor)
  }
  return blocks
}

// Extract all section IDs from the page
function extractSectionIds(source) {
  const ids = new Set()
  const regex = /id="([^"]+)"/g
  let match
  while ((match = regex.exec(source)) !== null) {
    ids.add(match[1])
  }
  return ids
}

// Extract all header nav hrefs that start with #
function extractHeaderHashHrefs(source) {
  const hrefs = []
  // Find the header.mast section
  const mastStart = source.indexOf('className="mast"')
  if (mastStart === -1) return hrefs
  const mastEnd = source.indexOf('</header>', mastStart)
  if (mastEnd === -1) return hrefs
  const mastContent = source.slice(mastStart, mastEnd)
  
  const hrefRegex = /href="(#[^"]+)"/g
  let match
  while ((match = hrefRegex.exec(mastContent)) !== null) {
    hrefs.push(match[1])
  }
  return hrefs
}

test('every header hash href has a matching section id in page.tsx', () => {
  const sectionIds = extractSectionIds(page)
  const headerHrefs = extractHeaderHashHrefs(landingNav)
  
  // #top is a special case - it's a span, not a section
  const specialCases = new Set(['#top'])
  
  for (const href of headerHrefs) {
    const id = href.slice(1) // remove #
    if (specialCases.has(href)) continue
    assert.ok(sectionIds.has(id), `Header href "${href}" has no matching section id="${id}" in page.tsx`)
  }
  
  // Also verify the expected nav links are present
  const expectedHrefs = ['#practice', '#journey', '#faq', '#details']
  for (const expected of expectedHrefs) {
    assert.ok(headerHrefs.includes(expected), `Expected header href "${expected}" not found`)
  }
})

test('footer back-to-top link points to #top', () => {
  const footerStart = page.indexOf('<footer className="footer"')
  assert.ok(footerStart !== -1, 'Footer not found')
  const footerEnd = page.indexOf('</footer>', footerStart)
  const footerContent = page.slice(footerStart, footerEnd)
  assert.match(footerContent, /href="#top"/, 'Footer should have back-to-top link')
})

test('hero CTA links point to existing sections', () => {
  const heroStart = page.indexOf('className="hero"')
  assert.ok(heroStart !== -1, 'Hero not found')
  const heroEnd = page.indexOf('</section>', heroStart)
  const heroContent = page.slice(heroStart, heroEnd)
  
  const sectionIds = extractSectionIds(page)
  const hrefRegex = /href="(#[^"]+)"/g
  let match
  while ((match = hrefRegex.exec(heroContent)) !== null) {
    const href = match[1]
    if (href === '#top') continue
    const id = href.slice(1)
    assert.ok(sectionIds.has(id), `Hero href "${href}" has no matching section id="${id}"`)
  }
})

test('journey foot link points to #faq', () => {
  const journeyStart = page.indexOf('id="journey"')
  assert.ok(journeyStart !== -1, 'Journey section not found')
  const journeyEnd = page.indexOf('</section>', journeyStart)
  const journeyContent = page.slice(journeyStart, journeyEnd)
  assert.match(journeyContent, /href="#faq"/, 'Journey foot should link to #faq')
})

test('details section share link is external', () => {
  const detailsStart = page.indexOf('id="details"')
  assert.ok(detailsStart !== -1, 'Details section not found')
  const detailsEnd = page.indexOf('</section>', detailsStart)
  const detailsContent = page.slice(detailsStart, detailsEnd)
  // WhatsApp share link should be external (either literal https://wa.me/ or shareWhatsApp variable)
  assert.ok(detailsContent.includes('shareWhatsApp') || detailsContent.includes('https://wa.me/'), 'Share WhatsApp link should be external')
})

test('LandingNav has login link in desktop header', () => {
  assert.match(landingNav, /href="\/login"/, 'LandingNav should have login link')
  assert.match(landingNav, /כניסה ללימוד/, 'Login link should have Hebrew text')
  assert.match(landingNav, /className="mast-login"/, 'Login link should have mast-login class')
})

test('LandingNav has login link in mobile menu', () => {
  assert.match(landingNav, /className="mobile-nav-login"/, 'Mobile menu should have login link')
  assert.match(landingNav, /כניסה ללימוד/, 'Mobile login link should have Hebrew text')
})

test('LandingNav has theme toggle in desktop header', () => {
  assert.match(landingNav, /LearnerThemeControl/, 'LandingNav should render LearnerThemeControl on desktop')
})

test('LandingNav has theme toggle in mobile menu', () => {
  // Check that LearnerThemeControl is rendered inside mobile-nav-theme
  const mobileThemeStart = landingNav.indexOf('mobile-nav-theme')
  assert.ok(mobileThemeStart !== -1, 'Mobile nav theme container should exist')
  const mobileThemeEnd = landingNav.indexOf('</div>', mobileThemeStart)
  const mobileThemeContent = landingNav.slice(mobileThemeStart, mobileThemeEnd)
  assert.match(mobileThemeContent, /LearnerThemeControl/, 'Mobile menu should have LearnerThemeControl')
})

test('the 1000px media query hides the desktop mast theme control', () => {
  const blocks = maxWidth1000Blocks(designCss)
  assert.ok(blocks.length > 0, 'expected a max-width:1000px media block')
  const themeBlocks = blocks.filter((block) => block.includes('mast-theme'))
  assert.ok(themeBlocks.length > 0, 'expected a 1000px media block to handle .mast-theme')
  assert.ok(
    themeBlocks.some((block) => block.includes('.mast .mast-theme{display:none}')),
    'the 1000px block must hide .mast .mast-theme so the desktop toggle cannot win on specificity',
  )
  for (const block of themeBlocks) {
    assert.doesNotMatch(block, /\.mobile-nav-theme\{display:none\}/, 'the mobile theme control must stay visible')
  }
})

test('light-mode text accents use a darker token instead of --gold', () => {
  const darkTokens = /var\(--terra\)|var\(--focus-on-paper\)/
  const lightRules = topLevelRules(designCss).filter((rule) => rule.selector.includes('[data-light]'))
  const accents = [
    '.mast-cta',
    '.journey-foot a',
    '.hero-copy>.hero-intro-link',
    '.nav a:hover',
    '.backtop:hover',
    '.mast-login:hover',
    '.mobile-nav-link:hover',
    '.mobile-nav-login:hover',
    '.badge',
  ]
  for (const accent of accents) {
    const matching = lightRules.filter((rule) =>
      rule.selector.split(',').some((part) => part.trim().endsWith(accent)),
    )
    assert.ok(matching.length > 0, `expected a [data-light] rule for ${accent}`)
    for (const rule of matching) {
      assert.doesNotMatch(rule.body, /var\(--gold\)/, `[data-light] ${accent} must not use var(--gold)`)
      assert.match(rule.body, darkTokens, `[data-light] ${accent} must use var(--terra) or var(--focus-on-paper)`)
    }
  }
  // Filled buttons keep the light gold background.
  assert.match(designCss, /\[data-light\] \.welcome-whatsapp \.button\{background:var\(--gold\);color:var\(--marketing-action-ink\)\}/)
  const tokensCss = read('../app/tokens.css')
  assert.match(tokensCss, /:root\{[^}]*--marketing-action-ink:#181c16;/)
  assert.match(tokensCss, /\[data-light\]\{[^}]*--marketing-action-ink:#181c16;/)
})

test('LandingNav closes the menu when the viewport leaves the 1000px breakpoint', () => {
  const mqStart = landingNav.indexOf("window.matchMedia('(max-width: 1000px)')")
  assert.ok(mqStart !== -1, 'LandingNav should listen to the 1000px media query')
  const mqEnd = landingNav.indexOf('\n  return (', mqStart)
  const effect = landingNav.slice(mqStart, mqEnd === -1 ? undefined : mqEnd)
  assert.match(effect, /if\s*\(\s*!event\.matches\s*\)\s*closeMenu\(false\)/, 'leaving the mobile query must close the menu without moving focus')
  assert.match(effect, /addEventListener\('change'/, 'the media query listener must be registered')
  assert.match(effect, /removeEventListener\('change'/, 'the media query listener must be cleaned up')
  assert.doesNotMatch(landingNav, /isMobile/, 'no isMobile render gate: it would flash the desktop nav on first paint')
})

test('mobile-nav-panel is height-capped and vertically scrollable', () => {
  const hasMaxHeight = designCss.includes('max-height:calc(100dvh - var(--mast-height))')
  const hasOverflowYAuto = designCss.includes('overflow-y:auto')
  assert.ok(hasMaxHeight, 'mobile-nav-panel:not([hidden]) must have max-height:calc(100dvh - var(--mast-height))')
  assert.ok(hasOverflowYAuto, 'mobile-nav-panel:not([hidden]) must have overflow-y:auto')
})
