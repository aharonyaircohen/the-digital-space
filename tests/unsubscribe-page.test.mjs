import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  alreadyResponse, confirmResponse, errorResponse, invalidResponse, notFoundResponse, successResponse,
  unsubscribeResultResponse,
} from '../app/emails/unsubscribe/view.ts'
import { unsubscribeCopy, unsubscribeCourseName, unsubscribeMarkSrc, unsubscribeSafetyLine, unsubscribeHelpLabel } from '../app/emails/unsubscribe/copy.ts'

const source = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')
const courseHref = '/courses/masa-banishima'

async function brandedPage(response, expectedStatus, title) {
  assert.equal(response.status, expectedStatus)
  assert.equal(response.headers.get('Content-Type'), 'text/html; charset=utf-8')
  assert.equal(response.headers.get('Cache-Control'), 'no-store')
  assert.equal(response.headers.get('X-Robots-Tag'), 'noindex')
  assert.equal(response.headers.get('Referrer-Policy'), 'no-referrer')
  const html = await response.text()
  assert.match(html, /<html lang="he" dir="rtl">/)
  assert.match(html, /<meta charset="utf-8">/)
  assert.match(html, /<meta name="viewport" content="width=device-width,initial-scale=1">/)
  assert.match(html, /<meta name="robots" content="noindex">/)
  assert.ok(html.includes(`<title>${title}</title>`), 'the Hebrew title is rendered')
  assert.ok(html.includes(`<h1>${title}</h1>`), 'the Hebrew title leads the card')
  assert.doesNotMatch(html, /Arial/)
  assert.match(html, /JourneySerif|JourneySans/)
  assert.ok(html.includes(`src="${unsubscribeMarkSrc}"`), 'the course mark is used')
  assert.ok(html.includes('/courses/masa-banishima/fonts/journey-serif.woff2'), 'the self-hosted serif font is declared')
  assert.ok(html.includes('/courses/masa-banishima/fonts/journey-sans.woff2'), 'the self-hosted sans font is declared')
  assert.ok(html.includes(unsubscribeSafetyLine), 'the public safety line with the period is rendered')
  assert.ok(html.includes('mailto:the.digital.reality.space@gmail.com'), 'the visible help mailto is rendered')
  assert.ok(html.includes(`href="${courseHref}"`), 'the back-to-course link is rendered')
  assert.ok(html.includes('חזרה לדף הקורס'), 'the back-to-course copy is rendered')
  assert.ok(html.includes(unsubscribeCourseName), 'the course name is rendered')
  assert.match(html, /var\(--[a-z-]+\)/, 'the page styles use design tokens')
  assert.match(html, /var\(--font-heading\)/, 'the heading font uses var(--font-heading)')
  assert.match(html, /var\(--on-night\)/, 'the body text uses var(--on-night)')
  return html
}

function declarationsFor(css, selector) {
  const rule = /([^{}]+)\{([^{}]*)\}/g
  let match
  while ((match = rule.exec(css))) {
    if (match[1].split(',').map(part => part.trim()).includes(selector)) return match[2]
  }
  return ''
}

test('light-theme links, the help mailto and the secondary button keep WCAG AA contrast', async () => {
  const html = await successResponse().text()
  const style = html.match(/<style>([\s\S]*?)<\/style>/)
  assert.ok(style, 'the branded page ships inline styles')
  const css = style[1]
  assert.match(css, /@media \(prefers-color-scheme:light\)/, 'automatic light mode is handled')
  // Legit contract update: explicit data-dark must win over OS-light fallback.
  assert.match(css, /:root:not\(\[data-light\]\):not\(\[data-dark\]\)\{/, 'auto-light fallback applies only when neither explicit attribute is set')
  assert.doesNotMatch(css, /@media \(prefers-color-scheme:light\)\{:root:not\(\[data-light\]\)\{/, 'auto-light fallback must not override explicit data-dark')

  const light = '[data-light]'
  const auto = ':root:not([data-light]):not([data-dark])'
  for (const [mode, prefix] of [['explicit light', light], ['automatic light', auto]]) {
    const link = declarationsFor(css, `${prefix} a`)
    const helpLink = declarationsFor(css, `${prefix} .help a`)
    const linkHover = declarationsFor(css, `${prefix} a:hover`)
    const helpHover = declarationsFor(css, `${prefix} .help a:hover`)
    const focus = declarationsFor(css, `${prefix} :focus-visible`)
    const secondary = declarationsFor(css, `${prefix} .button.secondary`)
    const secondaryHover = declarationsFor(css, `${prefix} .button.secondary:hover`)

    for (const [name, body] of [['a', link], ['.help a', helpLink], ['a:hover', linkHover], ['.help a:hover', helpHover]]) {
      assert.match(body, /color:var\(--(?:link-accent|ink)\)/, `${mode}: ${name} uses readable link text`)
      assert.doesNotMatch(body, /color:var\(--gold\)/, `${mode}: ${name} never uses gold text on cream`)
    }
    assert.match(focus, /outline-color:var\(--focus-on-paper\)/, `${mode}: focus ring uses the paper-safe token`)
    assert.match(secondary, /color:var\(--(?:link-accent|ink)\)/, `${mode}: secondary button text is readable`)
    assert.doesNotMatch(secondary, /color:var\(--gold\)/, `${mode}: secondary button never uses gold text`)
    assert.match(secondaryHover, /background:var\(--gold\)/, `${mode}: secondary hover keeps the gold fill`)
    assert.match(secondaryHover, /color:var\(--(?:on-gold|ink)\)/, `${mode}: secondary hover uses readable text on gold`)
    assert.doesNotMatch(secondaryHover, /color:var\(--(?:paper|night)\)/, `${mode}: secondary hover never uses cream text on gold`)
  }
})

test('the default dark brand link and its hover keep WCAG AA contrast', async () => {
  const html = await successResponse().text()
  const style = html.match(/<style>([\s\S]*?)<\/style>/)
  assert.ok(style, 'the branded page ships inline styles')
  const css = style[1]
  const brand = declarationsFor(css, '.brand')
  const brandHover = declarationsFor(css, '.brand:hover')
  assert.match(brand, /color:var\(--(?:on-night|ink|gold)\)/, 'the dark brand link uses a readable color')
  assert.doesNotMatch(brand, /color:var\(--terra\)/, 'the dark brand link never uses terra text')
  assert.match(brandHover, /color:var\(--(?:on-night|ink|gold)\)/, 'the dark brand hover uses a readable color')
  assert.doesNotMatch(brandHover, /color:var\(--terra\)/, 'the dark brand hover never uses terra text')
})

test('without a link secret the unsubscribe page answers plain 404 Not found', async () => {
  const response = notFoundResponse()
  assert.equal(response.status, 404)
  assert.equal(await response.text(), 'Not found')
})

test('an invalid or expired unsubscribe link is branded and answers 400', async () => {
  const response = invalidResponse()
  const html = await brandedPage(response, 400, unsubscribeCopy.invalidTitle)
  assert.ok(html.includes(unsubscribeCopy.invalidBody))
  assert.ok(!html.includes('<form'), 'an invalid link never renders the unsubscribe form')
})

test('the confirm page keeps the one-click form on the requested path and query', async () => {
  const response = confirmResponse('/emails/unsubscribe?u=7&t=synthetic-token-0001')
  const html = await brandedPage(response, 200, unsubscribeCopy.confirmTitle)
  assert.ok(html.includes(unsubscribeCopy.confirmBody))
  assert.ok(html.includes('>כן, להסיר אותי</button>'), 'the confirm button keeps its label')
  assert.match(html, /<form[^>]*method="post"[^>]*action="[^"]*"/)
  assert.ok(html.includes('action="/emails/unsubscribe?u=7&amp;t=synthetic-token-0001"'), 'the form action keeps the path and query')
})

test('an unsubscribe that removed the enrollment is the success page', async () => {
  const response = successResponse()
  const html = await brandedPage(response, 200, unsubscribeCopy.successTitle)
  assert.ok(html.includes(unsubscribeCopy.successBody))
  assert.ok(!html.includes(unsubscribeCopy.alreadyBody), 'the first-time copy is not the already-unsubscribed copy')
})

test('an unsubscribe that already removed the enrollment is the already-unsubscribed page', async () => {
  const response = alreadyResponse()
  const html = await brandedPage(response, 200, unsubscribeCopy.alreadyTitle)
  assert.ok(html.includes(unsubscribeCopy.alreadyBody))
  assert.ok(!html.includes(unsubscribeCopy.successBody), 'the already-unsubscribed copy is not the first-time success copy')
})

test('a failed unsubscribe answers the branded error page with 503', async () => {
  const response = errorResponse()
  const html = await brandedPage(response, 503, unsubscribeCopy.errorTitle)
  assert.ok(html.includes(unsubscribeCopy.errorBody))
})

test('the already-unsubscribed outcome follows the existing unsubscribe boolean', async () => {
  assert.equal(unsubscribeResultResponse(true).status, 200)
  assert.ok((await unsubscribeResultResponse(true).text()).includes(unsubscribeCopy.successTitle))
  assert.equal(unsubscribeResultResponse(false).status, 200)
  assert.ok((await unsubscribeResultResponse(false).text()).includes(unsubscribeCopy.alreadyTitle))
})

test('the shipped Hebrew copy keeps the approved wording with the new states', () => {
  assert.equal(unsubscribeCopy.invalidTitle, 'הקישור אינו תקין או שפג תוקפו')
  assert.equal(unsubscribeCopy.invalidBody, 'לא הצלחנו לאשר את קישור ההסרה. אפשר לכתוב אלינו ונסיר אותך.')
  assert.equal(unsubscribeCopy.confirmTitle, 'הסרה ממיילי הקורס')
  assert.equal(unsubscribeCopy.confirmBody, 'להפסיק לקבל מיילים על הקורס הזה? הגישה לקורס נשארת.')
  assert.equal(unsubscribeCopy.confirmButton, 'כן, להסיר אותי')
  assert.equal(unsubscribeCopy.successTitle, 'הוסרת ממיילי הקורס')
  assert.equal(unsubscribeCopy.successBody, 'לא נשלח לך יותר מייל על הקורס הזה. הגישה לקורס נשארת כרגיל.')
  assert.equal(unsubscribeCopy.alreadyTitle, 'כבר הוסרת ממיילי הקורס')
  assert.equal(unsubscribeCopy.alreadyBody, 'הכתובת הזו כבר לא מקבלת מיילים על הקורס הזה. הגישה לקורס נשארת כרגיל.')
  assert.equal(unsubscribeCopy.errorTitle, 'משהו השתבש')
  assert.equal(unsubscribeCopy.errorBody, 'לא הצלחנו להסיר אותך כרגע. נסו שוב מאוחר יותר.')
  assert.equal(unsubscribeHelpLabel, 'עזרה ויצירת קשר:')
  assert.equal(unsubscribeSafetyLine, 'עבודת נשימה, לא טיפול או תחליף לייעוץ מקצועי.')
})

test('the unsubscribe route keeps the no-secret, invalid, confirm and apply contract', () => {
  const routeSource = source('app/emails/unsubscribe/route.ts')
  const getBlock = routeSource.slice(routeSource.indexOf('export async function GET'), routeSource.indexOf('export async function POST'))
  const postBlock = routeSource.slice(routeSource.indexOf('export async function POST'))
  assert.doesNotMatch(getBlock, /unsubscribeEnrollment|getPayload/, 'GET only confirms and never applies or reads enrollment state')
  assert.match(postBlock, /if \('disabled' in check\) return notFoundResponse\(\)/)
  assert.match(routeSource, /if \('disabled' in check\) return notFoundResponse\(\)/)
  assert.match(routeSource, /if \(!check\.link\) return invalidResponse\(\)/)
  assert.match(routeSource, /return confirmResponse\(action\)/)
  assert.match(postBlock, /getPayload\(\{config\}\)/)
  assert.match(postBlock, /unsubscribeEnrollment\(payload\.db\.pool, check\.link\.userId, check\.link\.courseId\)/)
  assert.match(postBlock, /return unsubscribeResultResponse\(removed\)/)
  assert.match(postBlock, /catch \{/)
  assert.match(postBlock, /return errorResponse\(\)/)
})
