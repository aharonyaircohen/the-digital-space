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
  const mastContent = source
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

test('landing keeps a back-to-top target and the layout supplies shared footer', () => {
  assert.match(page, /<span id="top" \/>/)
  const layout = read('../app/(landing)/layout.tsx')
  assert.match(layout, /<SiteShell>\{children\}<\/SiteShell>/)
  const shell = read('../app/(learner)/_components/site-shell.tsx')
  assert.match(shell, /<SiteChrome/)
  assert.match(read('../app/(learner)/_components/site-chrome.tsx'), /<SiteFooter\s*\/>/)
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

test('local section nav delegates login and theme to the global header', () => {
  assert.match(landingNav, /<nav className="frame nav" aria-label="מסע בנשימה">/)
  assert.doesNotMatch(landingNav, /<header|LearnerThemeControl|mobile-nav|href="\/login/)
  const header = read('../app/(learner)/_components/site-header.tsx')
  assert.match(header, /<LearnerThemeControl\s*\/>/)
  assert.match(header, /\/login\?next=%2Flearn/)
  assert.match(header, /maxWidth="lg"/)
  assert.match(header, /flexWrap: 'nowrap'/)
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
  const darkTokens = /var\(--link-accent-paper\)|var\(--focus-on-paper\)/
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
  assert.match(designCss, /\[data-light\] \.welcome-whatsapp \.button\{background-color:var\(--gold\);background-image:var\(--cta-gradient\);color:var\(--marketing-action-ink\)\}/)
  const tokensCss = read('../app/tokens.css')
  assert.match(tokensCss, /:root\{[^}]*--marketing-action-ink:var\(--on-gold\);/)
  assert.match(tokensCss, /\[data-light\]\{[^}]*--marketing-action-ink:var\(--on-gold\);/)
})

test('local section links remain available without a breakpoint menu', () => {
  assert.equal(new Set([...landingNav.matchAll(/<a href="(#[^"]+)"/g)].map(match => match[1])).size, 4)
  assert.doesNotMatch(landingNav, /matchMedia|closeMenu|hidden=|isMobile/)
})

test('mobile-nav-panel is height-capped and vertically scrollable', () => {
  const hasMaxHeight = designCss.includes('max-height:calc(100dvh - var(--mast-height))')
  const hasOverflowYAuto = designCss.includes('overflow-y:auto')
  assert.ok(hasMaxHeight, 'mobile-nav-panel:not([hidden]) must have max-height:calc(100dvh - var(--mast-height))')
  assert.ok(hasOverflowYAuto, 'mobile-nav-panel:not([hidden]) must have overflow-y:auto')
})
