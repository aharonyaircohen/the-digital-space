import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')

const page = read('../app/(landing)/courses/masa-banishima/page.tsx')
const landingNav = read('../app/(landing)/courses/masa-banishima/_components/LandingNav.tsx')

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