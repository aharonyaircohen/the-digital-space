'use strict'

// Standalone staging-only, read-only QA for the admin held day-N email warnings.
// It never creates test data and never touches a protected course or user.
// Required env (values stay in memory, never logged):
//   HELD_WARNINGS_BASE_URL   staging origin, https
//   HELD_WARNINGS_COURSE_ID  explicitly chosen unprotected synthetic course id
//   HELD_WARNINGS_ADMIN_ID   numeric id of the enabled synthetic admin used to log in
//                            (operator-declared synthetic provenance; protected user 4 is rejected)
//   HELD_WARNINGS_EMAIL / HELD_WARNINGS_PASSWORD  enabled admin credentials
// Optional: HELD_WARNINGS_EVIDENCE_DIR for masked screenshots (default ./evidence).

const fs = require('node:fs')
const path = require('node:path')
const {captureMaskedScreenshot} = require('./visual-baseline-masking.cjs')

const PROTECTED_COURSE_IDS = new Set(['1', '2', '3', '17530', '17532'])
const PROTECTED_USER_IDS = new Set(['4'])
const STAGING_HOST = 'course-hub-private-preview.onrender.com'
const STAGING_ORIGIN = 'https://' + STAGING_HOST
const WIDTHS = [390, 1280]
const MISSING_LINK = 'מייל זה מוחזק כי לא מקושר אליו שיעור הקלטה.'
const RELEASE = 'לשחרור המייל: יש לפרסם את שיעור ההקלטה באותו קורס ולקשר אותו בשדה requiresLesson בתבנית המייל, לפני סגירת חלון השליחה.'
const DAILY = /^day-[1-9]\d*$/

function config(env = process.env) {
  const base = String(env.HELD_WARNINGS_BASE_URL ?? '')
  let origin
  try { origin = new URL(base).origin } catch { origin = null }
  if (!origin || origin !== base.replace(/\/$/, '') || origin !== STAGING_ORIGIN) throw new Error('staging-origin-required')
  const courseId = String(env.HELD_WARNINGS_COURSE_ID ?? '')
  if (!/^[1-9]\d*$/.test(courseId) || PROTECTED_COURSE_IDS.has(courseId)) throw new Error('unprotected-course-id-required')
  const adminId = String(env.HELD_WARNINGS_ADMIN_ID ?? '')
  if (!/^[1-9]\d*$/.test(adminId) || PROTECTED_USER_IDS.has(adminId)) throw new Error('unprotected-admin-id-required')
  const email = String(env.HELD_WARNINGS_EMAIL ?? ''), password = String(env.HELD_WARNINGS_PASSWORD ?? '')
  if (!email || !password) throw new Error('admin-credentials-required')
  return {origin, courseId, adminId, email, password,
    evidenceDir: path.resolve(String(env.HELD_WARNINGS_EVIDENCE_DIR ?? 'evidence'))}
}

// Pure identity check for the operator-declared synthetic admin. Only the id,
// role and disabled flag of the Payload login user are ever passed here.
function validateAdminIdentity(user, declaredId) {
  if (!user || typeof user !== 'object' || Array.isArray(user)) return false
  const id = String(user.id)
  return id === String(declaredId ?? '') && !PROTECTED_USER_IDS.has(id) &&
    user.role === 'admin' && user.disabled === false
}

// Read-only guard: same-origin GET/HEAD plus the single admin login POST.
async function guard(route) {
  const request = route.request()
  let url
  try { url = new URL(request.url()) } catch { return route.abort('blockedbyclient') }
  if (url.origin !== STAGING_ORIGIN) return route.abort('blockedbyclient')
  if (request.method() === 'POST' && url.pathname === '/admin/api/users/login') return route.continue()
  if (request.method() !== 'GET' && request.method() !== 'HEAD' && request.method() !== 'OPTIONS') return route.abort('blockedbyclient')
  return route.continue()
}

function warningKeys(text) {
  return [...new Set(text.match(/\bday-[1-9]\d*\b/g) ?? [])]
}

async function runHeldEmailWarnings({browser, settings, record, note}) {
  const {origin, courseId, adminId, email, password, evidenceDir} = settings
  const context = await browser.newContext({serviceWorkers: 'block'})
  try {
    await context.route('**/*', guard)
    const page = await context.newPage()
    await page.goto(origin + '/admin/login', {waitUntil: 'domcontentloaded', timeout: 45000})
    const login = await page.evaluate(async ({email, password}) => {
      try {
        const response = await fetch('/admin/api/users/login', {method: 'POST', credentials: 'same-origin', redirect: 'error',
          headers: {'Content-Type': 'application/json'}, body: JSON.stringify({email, password})})
        if (response.status !== 200) return {status: response.status, user: null}
        try {
          const body = await response.json()
          const user = body && body.user && typeof body.user === 'object'
            ? {id: body.user.id, role: body.user.role, disabled: body.user.disabled}
            : null
          return {status: response.status, user}
        } catch { return {status: response.status, user: null} }
      } catch { return {status: 0, user: null} }
    }, {email, password})
    record({scope: 'held-email-warnings', name: 'admin login', ok: login.status === 200, detail: 'HTTP ' + login.status})
    if (login.status !== 200) return {ok: false}
    if (!validateAdminIdentity(login.user, adminId)) {
      record({scope: 'held-email-warnings', name: 'admin identity', ok: false,
        detail: 'authenticated identity is not the declared unprotected synthetic admin'})
      return {ok: false}
    }
    record({scope: 'held-email-warnings', name: 'admin identity', ok: true, detail: 'declared unprotected synthetic admin'})

    const response = await page.request.get(`${origin}/admin/api/course-emails?where[course][equals]=${courseId}&depth=0&pagination=false&limit=100`)
    record({scope: 'held-email-warnings', name: 'read templates', ok: response.status() === 200, detail: 'HTTP ' + response.status()})
    if (response.status() !== 200) return {ok: false}
    const docs = (await response.json()).docs
    if (!Array.isArray(docs)) return {ok: false}
    const expected = [...new Set(docs.filter(doc => DAILY.test(String(doc.key)) && doc.requiresLesson == null)
      .map(doc => String(doc.key)))].sort()
    const linkedOrOther = docs.filter(doc => !(DAILY.test(String(doc.key)) && doc.requiresLesson == null)).map(doc => String(doc.key))
    if (!expected.length) {
      note('held-email-warnings unavailable: the selected course has no unlinked day-N template; choose another unprotected synthetic course')
      return {ok: false, unavailable: true}
    }

    await page.goto(`${origin}/admin/collections/courses/${courseId}`, {waitUntil: 'networkidle', timeout: 60000})
    const notes = page.locator('[role=note]')
    const count = await notes.count()
    const texts = await notes.allInnerTexts()
    const found = [...new Set(texts.flatMap(warningKeys))].sort()
    record({scope: 'held-email-warnings', name: 'one warning per unlinked day-N template',
      ok: count === expected.length && JSON.stringify(found) === JSON.stringify(expected),
      detail: `warnings=${count} expected=${expected.length}`})
    record({scope: 'held-email-warnings', name: 'linked and non-day templates have no warning',
      ok: !texts.some(text => linkedOrOther.some(key => warningKeys(text).includes(key))), detail: 'no unexpected keys'})
    record({scope: 'held-email-warnings', name: 'warning copy and release explanation',
      ok: texts.every(text => text.includes(MISSING_LINK) && text.includes(RELEASE)), detail: 'Hebrew copy present'})

    fs.mkdirSync(evidenceDir, {recursive: true})
    for (const width of WIDTHS) {
      await page.setViewportSize({width, height: 900})
      await page.waitForTimeout(250)
      const geometry = await page.evaluate(() => {
        const doc = document.documentElement
        const field = document.querySelector('fieldset')
        return {overflow: doc.scrollWidth <= doc.clientWidth + 1,
          field: !field || field.scrollWidth <= field.clientWidth + 1}
      })
      record({scope: 'held-email-warnings', name: `layout ${width}`, ok: geometry.overflow && geometry.field,
        detail: geometry.overflow && geometry.field ? 'no page overflow' : 'overflow detected'})
      const focus = await notes.first().evaluate(el => {
        const link = el.closest('tr')?.querySelector('a')
        if (!link) return false
        link.focus()
        return document.activeElement === link
      })
      record({scope: 'held-email-warnings', name: `keyboard ${width}`, ok: focus, detail: focus ? 'edit link focusable' : 'edit link unreachable'})
      const shot = await captureMaskedScreenshot(page, {fullPage: true, emailRequired: false})
      const file = path.join(evidenceDir, `held-email-warnings-${width}-${shot.masking.status}.png`)
      fs.writeFileSync(file, shot.bytes, {mode: 0o600})
      record({scope: 'held-email-warnings', name: `screenshot ${width}`, ok: true, detail: `masked=${shot.masking.regions} bytes=${shot.bytes.length}`})
    }
    return {ok: true}
  } finally {
    await context.close().catch(() => {})
  }
}

async function main() {
  const {chromium} = require('playwright')
  const {chromiumLaunchOptions} = require('./browser-launch.cjs')
  const records = []
  const record = entry => { records.push(entry); if (!entry.ok) process.exitCode = 1 }
  const note = message => records.push({scope: 'held-email-warnings', name: 'note', ok: true, detail: message})
  const browser = await chromium.launch(chromiumLaunchOptions())
  try {
    const result = await runHeldEmailWarnings({browser, settings: config(), record, note})
    if (result.unavailable) process.exitCode = 2
    console.log(JSON.stringify({scope: 'held-email-warnings', ok: records.every(item => item.ok), records}, null, 2))
  } finally {
    await browser.close()
  }
}

module.exports = {runHeldEmailWarnings, config, guard, warningKeys, validateAdminIdentity}

if (require.main === module) main().catch(error => {
  console.log(JSON.stringify({scope: 'held-email-warnings', ok: false, error: String(error.message || 'failed').slice(0, 120)}))
  process.exit(1)
})
