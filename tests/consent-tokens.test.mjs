import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
const consentCss = read('../public/courses/masa-banishima/consent.css')
const tokensCss = read('../app/tokens.css')
const designCss = read('../public/courses/masa-banishima/design.css')
const consentPage = read('../app/(landing)/courses/masa-banishima/consent/page.tsx')
const welcomePage = read('../app/(landing)/courses/masa-banishima/welcome/page.tsx')
const pages = [consentPage, welcomePage]

// design.css is landing chrome and out of scope; the other stylesheets linked by
// these two pages are the ones this task must keep free of literal colors.
const linkedCss = new Set()
for (const page of pages) {
  for (const match of page.matchAll(/landingAsset\('([^']+\.css)'\)/g)) linkedCss.add(match[1])
}
const inScopeCss = [...linkedCss].filter((name) => name !== 'design.css').map((name) => read(`../public/courses/masa-banishima/${name}`))

const token = (name) => {
  const match = tokensCss.match(new RegExp(`(?:^|[;{\\s])${name}:\\s*(#[0-9a-fA-F]{6})\\b`))
  assert.ok(match, `${name} token must exist in tokens.css`)
  return match[1]
}
const luminance = (value) => {
  const [r, g, b] = [0, 2, 4].map((i) => {
    const s = parseInt(value.slice(i + 1, i + 3), 16) / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a, b) => {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (l1 + 0.05) / (l2 + 0.05)
}

const rawColor = /(?:^|[^\w-])#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![\w-])|\b(?:rgba?|hsla?)\s*\(/i

test('consent and welcome pages load only token-based stylesheets beyond landing chrome', () => {
  assert.deepEqual([...linkedCss].sort(), ['consent.css', 'design.css'])
  assert.ok(inScopeCss.length > 0, 'there should be at least one in-scope stylesheet to check')
  for (const css of inScopeCss) {
    const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '')
    assert.doesNotMatch(withoutComments, rawColor, 'in-scope CSS must use tokens, not raw hex/rgb/hsl colors')
  }
})

test('every token referenced by the in-scope CSS is defined by the portal or landing chrome', () => {
  const defined = new Set(
    [...(tokensCss + designCss).matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1]),
  )
  for (const css of inScopeCss) {
    for (const match of css.matchAll(/var\(\s*(--[\w-]+)/g)) {
      assert.ok(defined.has(match[1]), `${match[1]} must be a defined token`)
    }
  }
})

test('consent.css aligns colors, spacing, type and radius with portal tokens', () => {
  assert.match(consentCss, /\.consent-lead\{[^}]*color:var\(--on-night-muted\)/)
  assert.match(consentCss, /\.consent-error\{[^}]*background:var\(--night-3\)[^}]*color:var\(--on-night\)[^}]*border:1px solid var\(--terra\)/)
  assert.match(consentCss, /\[data-light\] \.consent-lead\{color:var\(--ink-muted\)\}/)
  assert.match(consentCss, /\[data-light\] \.consent-error\{[^}]*background:var\(--paper\)[^}]*color:var\(--ink\)/)
  assert.match(consentCss, /\[data-light\] \.consent-card\{[^}]*background:var\(--paper-2\)[^}]*border-color:var\(--line-paper\)/)
  assert.match(consentCss, /\[data-light\] \.consent-form input\[type=text\][^}]*border-color:var\(--line-paper-ui\)/)
  assert.match(consentCss, /\[data-light\] \.consent-form input:focus-visible,[^}]*outline-color:var\(--focus-on-paper\)/)
  assert.match(consentCss, /border-radius:var\(--r-lg\)/)
  assert.match(consentCss, /border-radius:var\(--r-md\)/)
  assert.match(consentCss, /border-radius:var\(--r-sm\)/)
  assert.match(consentCss, /font:500 var\(--fs-h1\)\/var\(--lh-heading\) var\(--heading\)/)
  assert.match(consentCss, /\.consent-cta\{display:flex;flex-wrap:wrap;align-items:center;gap:/)
  assert.match(consentCss, /\.cta-price\{[^}]*white-space:nowrap/)
  assert.match(consentCss, /\[data-light\] \.cta-price\{color:var\(--terra\)\}/)
  assert.match(consentCss, /min-height:44px;min-width:44px/)
})

test('native consent inputs keep a WCAG 3:1 boundary on dark and light surfaces', () => {
  const onNightMuted = token('--on-night-muted')
  const night3 = token('--night-3')
  const night2 = token('--night-2')
  const linePaperUi = token('--line-paper-ui')
  const paper = token('--paper')
  const paper2 = token('--paper-2')

  // dark: input border vs input fill (night-3 / --darker) and surrounding card (night-2)
  assert.ok(contrast(onNightMuted, night3) >= 3, `dark input border must clear 3:1 vs input fill (${contrast(onNightMuted, night3).toFixed(2)})`)
  assert.ok(contrast(onNightMuted, night2) >= 3, `dark input border must clear 3:1 vs card (${contrast(onNightMuted, night2).toFixed(2)})`)

  // light: input border vs input fill (paper) and surrounding card (paper-2)
  assert.ok(contrast(linePaperUi, paper) >= 3, `light input border must clear 3:1 vs input fill (${contrast(linePaperUi, paper).toFixed(2)})`)
  assert.ok(contrast(linePaperUi, paper2) >= 3, `light input border must clear 3:1 vs card (${contrast(linePaperUi, paper2).toFixed(2)})`)

  // actual native input selector uses the readable dark token; light override retained
  assert.match(consentCss, /\.consent-form input\[type=text\],\.consent-form input\[type=email\],\.consent-form input\[type=tel\]\{[^}]*border:1px solid var\(--on-night-muted\)/)
  assert.match(consentCss, /\[data-light\] \.consent-form input\[type=text\],\[data-light\] \.consent-form input\[type=email\],\[data-light\] \.consent-form input\[type=tel\]\{[^}]*border-color:var\(--line-paper-ui\)/)
})

test('consent mechanics, wording, price and footer remain unchanged', () => {
  assert.match(consentPage, /<input type="checkbox" name="safety" value="on" required \/>/)
  assert.match(consentPage, /<input type="checkbox" name="marketing" value="on" \/>/)
  for (const page of pages) {
    assert.doesNotMatch(page, /<input[^>]*type="checkbox"[^>]*\b(checked|defaultChecked)\b/)
    assert.ok(page.includes('עבודת נשימה, לא טיפול או תחליף לייעוץ מקצועי.'))
    assert.doesNotMatch(page, /520\s*₪/)
  }
  assert.ok(consentPage.includes('{safetyWording}'))
  assert.ok(consentPage.includes("from '../../../../../landing/site'"))
  assert.match(consentPage, /<form id="consent-form" method="post" action=\{consentSubmitPath\} className="consent-form">/)
  for (const name of ['safety', 'marketing', 'firstName', 'lastName', 'email', 'phone', 'scholarshipCode']) {
    assert.ok(consentPage.includes(`name="${name}"`), `${name} field must stay in the form`)
  }
  assert.ok(
    consentPage.includes('<div className="consent-cta"><button className="button primary" type="submit">המשך לתשלום <span aria-hidden="true">↗</span></button><span className="cta-price">{landingPriceLabel}</span></div>'),
  )
})
