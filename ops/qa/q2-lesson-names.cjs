'use strict'

const path = require('path')

const STAGING_ORIGIN = 'https://course-hub-private-preview.onrender.com'
const FORBIDDEN_COURSE_IDS = new Set([17530, 17532])
const LESSONS_DIALOG_NAME = 'שיעורי הווידאו'

function assertAllowedBaseUrl(raw) {
  const u = new URL(String(raw || '').trim())
  if (u.username || u.password) throw new Error('q2-lesson-names: base URL credentials are not allowed')
  if (u.search || u.hash) throw new Error('q2-lesson-names: base URL must not include query/hash')
  const origin = u.origin
  if (origin === STAGING_ORIGIN) return { origin, url: u }
  if (u.protocol === 'http:') {
    const host = u.hostname
    if (host === '127.0.0.1' || host === 'localhost' || host === '[::1]') return { origin, url: u }
    if (host === '0.0.0.0') throw new Error('q2-lesson-names: 0.0.0.0 is not allowed')
  }
  throw new Error(`q2-lesson-names: base URL origin is not allowed: ${origin}`)
}

function normalizeVisibleText(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}\s:]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function extractSnapshotName(line) {
  const m = String(line || '').match(/^\s*-\s*button\s+"((?:[^"\\]|\\.)*)"/)
  if (!m) return null
  return m[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\')
}

function isForbiddenCourseUrl(url) {
  for (const id of FORBIDDEN_COURSE_IDS) {
    const sid = String(id)
    // Exact segment match (not prefix): /17530 or /17530/ or end-of-path.
    const seg = new RegExp(`(^|/)${sid}(/|$)`)
    if (seg.test(url.pathname)) return true
    if (url.searchParams.get('courseId') === sid) return true
  }
  return false
}

function isAllowedNavigation(url, baseOrigin) {
  let u
  try { u = new URL(url) } catch { return false }
  if (u.origin !== baseOrigin) return false
  if (isForbiddenCourseUrl(u)) return false
  return true
}

async function installGuard(context, scope, baseOrigin, recordBlocked) {
  await context.route('**/*', (route) => {
    const req = route.request()
    const method = req.method().toUpperCase()
    let url
    try { url = new URL(req.url()) } catch { recordBlocked(`${scope} invalid-url ${method}`); return route.abort() }
    if (url.origin !== baseOrigin) {
      recordBlocked(`${scope} off-origin ${method} ${url.origin}${url.pathname}`)
      return route.abort()
    }
    if (isForbiddenCourseUrl(url)) {
      recordBlocked(`${scope} forbidden-course ${method} ${url.pathname}`)
      return route.abort()
    }
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return route.continue()
    if (method === 'POST') {
      const p = url.pathname
      // Same-origin login POST only; all other writes blocked.
      if (p === '/auth/test-login' || p === '/login/test' || p === '/api/users/login') return route.continue()
    }
    recordBlocked(`${scope} blocked-write ${method} ${url.pathname}`)
    return route.abort()
  })
}

async function login(page, { baseOrigin, target, email, password, note }) {
  const loginPath = target === 'prod' ? '/login/test?next=/learn' : '/login?next=/learn'
  await page.goto(baseOrigin + loginPath, { waitUntil: 'load', timeout: 90000 })
  await page.waitForLoadState('networkidle').catch(() => {})
  await page.fill('input[name=email], input[type=email]', email)
  await page.fill('input[name=password], input[type=password]', password)
  await page.click('button[type=submit]')
  await page.waitForURL(u => new URL(u).pathname.startsWith('/learn'), { timeout: 90000 })
  await page.waitForLoadState('networkidle').catch(() => {})
  note(`[q2-lesson-names] logged in -> ${new URL(page.url()).pathname}`)
}

async function discoverVideoCourse(page, baseOrigin) {
  await page.goto(baseOrigin + '/learn', { waitUntil: 'load', timeout: 90000 })
  await page.waitForLoadState('networkidle').catch(() => {})

  // Prefer explicit video lesson link (href contains ?lesson= and numeric /learn/<id> path).
  // Fallback: a plain course link inside a card (article/listitem) whose type label says
  // "קורס וידאו" (type is rendered elsewhere in the card, not in the link text).
  const candidates = await page.evaluate(({ baseOrigin, forbiddenIds }) => {
    const forbidden = new Set(forbiddenIds.map(Number))
    const out = []
    const anchors = Array.from(document.querySelectorAll('a[href*="/learn/"]'))
    for (const a of anchors) {
      const href = a.getAttribute('href') || ''
      let u
      try { u = new URL(href, baseOrigin) } catch { continue }
      if (u.origin !== baseOrigin) continue
      const m = u.pathname.match(/^\/learn\/(\d+)(?:\/|$)/)
      if (!m) continue
      const courseId = Number(m[1])
      if (!Number.isInteger(courseId) || forbidden.has(courseId)) continue
      const label = (a.getAttribute('aria-label') || a.textContent || '').trim()
      const hasLesson = u.searchParams.has('lesson')
      const ownVideo = label.includes('קורס וידאו')
      // Tight card fallback: enclosing article/listitem contains the type label.
      const card = a.closest('article, li, [role="listitem"]')
      const cardText = card ? (card.textContent || '') : ''
      const cardHasVideoType = !ownVideo && cardText.includes('קורס וידאו')
      if (hasLesson || ownVideo || cardHasVideoType) {
        out.push({ courseId, href: u.pathname + u.search + u.hash, hasLesson, isVideoCard: ownVideo || cardHasVideoType })
      }
    }
    return out
  }, { baseOrigin, forbiddenIds: [...FORBIDDEN_COURSE_IDS] })

  // Dedupe by courseId keeping the strongest signal (hasLesson > isVideoCard).
  const byId = new Map()
  for (const c of candidates) {
    const prev = byId.get(c.courseId)
    if (!prev || (Number(c.hasLesson) - Number(prev.hasLesson) || Number(c.isVideoCard) - Number(prev.isVideoCard)) > 0) {
      byId.set(c.courseId, c)
    }
  }
  const deduped = [...byId.values()]
  deduped.sort((a, b) => Number(b.hasLesson) - Number(a.hasLesson) || Number(b.isVideoCard) - Number(a.isVideoCard))
  const found = deduped[0]
  if (!found) return null
  return { courseId: found.courseId, path: `/learn/${found.courseId}` }
}

async function assertTheme(page, colorScheme, scope, shot, record) {
  const expected = colorScheme === 'dark' ? 'dark' : 'light'
  // Wait for the actual document attribute to match the requested scheme.
  // The app uses data-dark/data-light attributes (not data-theme) and may apply
  // the persisted tdspace-preview-theme before first paint via initScript.
  let attrState = null
  try {
    await page.waitForFunction((exp) => {
      const html = document.documentElement
      const hasDark = html.hasAttribute('data-dark')
      const hasLight = html.hasAttribute('data-light')
      const path = location.pathname
      const pathOk = path === '/learn' || path.startsWith('/learn/') || path.startsWith('/courses/')
      return pathOk && ((exp === 'dark' && hasDark && !hasLight) || (exp === 'light' && hasLight && !hasDark))
    }, expected, { timeout: 15000 })
  } catch {
    // fall through to record actual state
  }
  attrState = await page.evaluate(() => {
    const html = document.documentElement
    // Radiogroup may be inside a drawer at 390; do not require visibility and do not toggle.
    const groups = [...document.querySelectorAll('[role="radiogroup"][aria-label="ערכת צבעים"]')]
    const group = groups.find(el => !el.disabled) || groups[0] || null
    const radios = group ? [...group.querySelectorAll('[role="radio"]')] : []
    const checked = radios.find(r => r.getAttribute('aria-checked') === 'true') || null
    return {
      present: !!group,
      count: radios.length,
      value: checked?.getAttribute('data-theme-mode') || checked?.getAttribute('value') || null,
      hasDark: html.hasAttribute('data-dark'),
      hasLight: html.hasAttribute('data-light'),
      stored: localStorage.getItem('tdspace-preview-theme'),
      path: location.pathname,
    }
  })
  const attrMatches = expected === 'dark' ? (attrState.hasDark && !attrState.hasLight) : (attrState.hasLight && !attrState.hasDark)
  const pathOk = attrState.path === '/learn' || attrState.path.startsWith('/learn/') || attrState.path.startsWith('/courses/')
  const ok = attrMatches && pathOk
  record({
    scope,
    name: `theme document attribute matches ${expected}`,
    ok,
    detail: `expected=${expected} hasDark=${attrState.hasDark} hasLight=${attrState.hasLight} stored=${attrState.stored} radio=${attrState.value} count=${attrState.count} path=${attrState.path}`,
    shot: await shot(`q2-lesson-names-theme-${expected}`),
  })
  return ok
}

async function collectLessonRows(page) {
  const rows = page.locator('ol > li button:visible')
  const count = await rows.count()
  const items = []
  for (let i = 0; i < count; i++) {
    const row = rows.nth(i)
    const snapshot = await row.ariaSnapshot().catch(() => '')
    const nameLine = String(snapshot).split('\n').find(line => /^\s*-\s*button\s+"/.test(line)) || ''
    const accessibleName = extractSnapshotName(nameLine)
    const data = await row.evaluate((el) => {
      const text = (node) => {
        if (!node) return ''
        if (node.nodeType === Node.TEXT_NODE) return node.nodeValue || ''
        if (node.nodeType !== Node.ELEMENT_NODE) return ''
        const tag = node.tagName.toLowerCase()
        // Skip non-visible/invisible content; keep visible aria-hidden text (number/current).
        if (tag === 'script' || tag === 'style' || tag === 'svg' || tag === 'img') return ''
        let out = ''
        for (const child of node.childNodes) out += text(child)
        return out
      }
      // Completed mark is the CheckMark SVG (only SVG in the row).
      const completed = el.querySelectorAll('svg').length > 0
      return { visibleText: text(el), completed }
    })
    items.push({ index: i, accessibleName, visibleText: String(data.visibleText || ''), completed: !!data.completed })
  }
  return items
}

async function openLessonDialogAt390(page) {
  const section = page.locator('section[aria-labelledby$="-playing"]')
  await section.first().waitFor({ state: 'visible', timeout: 20000 })
  const trigger = section.locator('button[aria-haspopup="dialog"]').first()
  await trigger.waitFor({ state: 'visible', timeout: 20000 })
  await trigger.focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog', { name: LESSONS_DIALOG_NAME })
  await dialog.waitFor({ state: 'visible', timeout: 15000 })
  return dialog
}

function evaluateRows(items) {
  const rowResults = []
  for (const item of items) {
    const visibleNorm = normalizeVisibleText(item.visibleText)
    const nameNorm = normalizeVisibleText(item.accessibleName || '')
    const problems = []
    if (!item.accessibleName) problems.push('missing-accessible-name')
    if (!visibleNorm) problems.push('missing-visible-text')
    if (visibleNorm && nameNorm && !nameNorm.includes(visibleNorm)) {
      problems.push('accessible-name-does-not-contain-whole-visible-text')
    }
    // Visible index must be present in the visible DOM text and in the computed name.
    const indexMatch = item.visibleText.match(/^\s*(\d+)/)
    if (!indexMatch) problems.push('missing-visible-index')
    else {
      const idx = indexMatch[1]
      if (!new RegExp(`(^|\\s)${idx}(\\s|$)`).test(visibleNorm)) problems.push('visible-index-not-in-visible-text')
      if (!new RegExp(`(^|\\s)${idx}(\\s|$)`).test(nameNorm)) problems.push('visible-index-not-in-accessible-name')
    }
    // Completed info: detected from actual CheckMark SVG presence (only SVG in row).
    // The visible word "הושלם" is not rendered; the computed accessible name must include it.
    const completed = item.completed === true
    const visibleHasCompleted = item.visibleText.includes('הושלם')
    const nameHasCompleted = (item.accessibleName || '').includes('הושלם')
    if (completed && !nameHasCompleted) problems.push('completed-flag-but-missing-from-name')
    if (visibleHasCompleted && !nameHasCompleted) problems.push('completed-visible-but-missing-from-name')
    // Current marker is visible (aria-hidden chip) and must be represented in name.
    const visibleHasCurrent = item.visibleText.includes('שיעור נוכחי')
    const nameHasCurrent = (item.accessibleName || '').includes('שיעור נוכחי')
    if (visibleHasCurrent && !nameHasCurrent) problems.push('current-visible-but-missing-from-name')

    rowResults.push({
      index: item.index,
      ok: problems.length === 0,
      problems,
      visibleText: item.visibleText,
      accessibleName: item.accessibleName,
      visibleNorm,
      nameNorm,
    })
  }
  return rowResults
}

async function runQ2LessonNames(options) {
  const {
    browser, baseUrl, target, email, password, outDir,
    record, note, attachErrorCollectors, baseOrigin: baseOriginArg,
    isolated = false, onBlocked,
  } = options
  const scope = 'q2-lesson-names'
  // Validate RAW baseUrl (not a stripped/normalized derivative) before any navigation.
  const raw = String(baseUrl || baseOriginArg || '').trim()
  let parsed
  try { parsed = new URL(raw) } catch {
    record({ scope, name: 'lesson names base URL', ok: false, detail: 'invalid base URL' })
    return { totalRows: 0, failedRows: 0, problems: ['invalid base URL'] }
  }
  if (parsed.username || parsed.password) {
    record({ scope, name: 'lesson names base URL', ok: false, detail: 'credentials in base URL are not allowed' })
    return { totalRows: 0, failedRows: 0, problems: ['credentials in base URL'] }
  }
  if (parsed.search || parsed.hash) {
    record({ scope, name: 'lesson names base URL', ok: false, detail: 'base URL must not include query/hash' })
    return { totalRows: 0, failedRows: 0, problems: ['base URL query/hash not allowed'] }
  }
  if (parsed.hostname === '0.0.0.0') {
    record({ scope, name: 'lesson names base URL', ok: false, detail: '0.0.0.0 is not allowed' })
    return { totalRows: 0, failedRows: 0, problems: ['0.0.0.0 not allowed'] }
  }
  const origin = parsed.origin
  const isLoopback = parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.hostname === '[::1]')
  const isStaging = origin === STAGING_ORIGIN && parsed.protocol === 'https:'
  const allowedOrigin = isStaging || isLoopback

  // Matching/isolated mode: refuse non-staging target before navigation.
  if (isolated && target !== 'staging') {
    record({ scope, name: 'lesson names isolated mode', ok: false, detail: `refused: isolated mode requires TARGET=staging (got ${String(target || '')})` })
    return { totalRows: 0, failedRows: 0, problems: ['isolated mode requires staging target'] }
  }
  // Default mode: skip on prod or disallowed origin without creating a context or GETting anything.
  if (!isolated && !allowedOrigin) {
    const detail = `skipped: not applicable on origin ${origin}`
    record({ scope, name: 'lesson names (staging/local only)', ok: true, detail, skipped: true })
    return { totalRows: 0, failedRows: 0, problems: [], skipped: true }
  }
  if (!isolated && target === 'prod') {
    record({ scope, name: 'lesson names (staging/local only)', ok: true, detail: 'skipped on prod default (no context/GET)', skipped: true })
    return { totalRows: 0, failedRows: 0, problems: [], skipped: true }
  }
  // Isolated mode also refuses disallowed origins (prod URL) before navigation.
  if (isolated && !allowedOrigin) {
    record({ scope, name: 'lesson names isolated mode', ok: false, detail: `refused: isolated mode requires exact staging or HTTP loopback origin (${origin})` })
    return { totalRows: 0, failedRows: 0, problems: ['isolated mode requires staging or HTTP loopback origin'] }
  }
  const baseOrigin = origin

  const viewports = [
    { width: 390, height: 844, name: '390' },
    { width: 1280, height: 800, name: '1280' },
  ]
  const schemes = ['light', 'dark']
  let totalRows = 0
  let failedRows = 0
  const caseProblems = []

  for (const vp of viewports) {
    for (const scheme of schemes) {
      const tag = `${vp.name}-${scheme}`
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        locale: 'he-IL',
        colorScheme: scheme,
        serviceWorkers: 'block',
      })
      // Persist requested theme before first navigation so the app hydrates the
      // intended scheme without toggling UI (radiogroup may be in drawer at 390).
      await context.addInitScript((value) => {
        try { localStorage.setItem('tdspace-preview-theme', value) } catch {}
      }, scheme)
      const blocked = []
      await installGuard(context, `${scope}:${tag}`, baseOrigin, (msg) => {
        blocked.push(msg)
        if (typeof onBlocked === 'function') onBlocked(msg)
      })
      const page = await context.newPage()
      attachErrorCollectors(page, `${scope}:${tag}`)
      const shot = async (name) => {
        const file = path.join(outDir, `${name}-${tag}.png`)
        await page.screenshot({ path: file, fullPage: false, timeout: 15000 })
        return file
      }
      try {
        await login(page, { baseOrigin, target, email, password, note })
        const themeOk = await assertTheme(page, scheme, `${scope}:${tag}`, shot, record)
        if (!themeOk) caseProblems.push(`${tag}: theme mismatch`)

        const course = await discoverVideoCourse(page, baseOrigin)
        if (!course) {
          record({ scope: `${scope}:${tag}`, name: 'discover video course', ok: false, detail: 'no video course discovered from /learn (expected ?lesson= link or קורס וידאו card)' })
          caseProblems.push(`${tag}: missing video course`)
          continue
        }
        note(`[${scope}:${tag}] video course ${course.path}`)

        await page.goto(baseOrigin + course.path, { waitUntil: 'load', timeout: 90000 })
        await page.waitForLoadState('networkidle').catch(() => {})
        await page.locator('section[aria-labelledby$="-playing"]').first().waitFor({ state: 'visible', timeout: 30000 })
        await page.waitForTimeout(500)

        if (vp.width === 390) {
          const dialog = await openLessonDialogAt390(page)
          await dialog.locator('ol > li button').first().waitFor({ state: 'visible', timeout: 15000 })
        } else {
          // Desktop list is visible in place.
          await page.locator('ol > li button').first().waitFor({ state: 'visible', timeout: 15000 })
        }

        const rows = await collectLessonRows(page)
        if (rows.length === 0) {
          record({ scope: `${scope}:${tag}`, name: 'lesson rows present', ok: false, detail: 'no visible lesson rows found', shot: await shot('q2-lesson-names-no-rows') })
          caseProblems.push(`${tag}: no rows`)
          continue
        }
        const evaluated = evaluateRows(rows)
        for (const row of evaluated) {
          totalRows += 1
          if (!row.ok) {
            failedRows += 1
            caseProblems.push(`${tag} row ${row.index}: ${row.problems.join(', ')}`)
          }
          record({
            scope: `${scope}:${tag}`,
            name: `lesson row ${row.index + 1} accessible name matches visible label`,
            ok: row.ok,
            detail: `visible="${row.visibleText}" | name="${row.accessibleName || ''}"${row.problems.length ? ` | problems=${row.problems.join(',')}` : ''}`,
          })
        }
        record({
          scope: `${scope}:${tag}`,
          name: 'lesson rows aggregate',
          ok: evaluated.every(r => r.ok),
          detail: `rows=${evaluated.length} failed=${evaluated.filter(r => !r.ok).length} blocked=${blocked.length}`,
          shot: await shot('q2-lesson-names'),
        })
      } catch (err) {
        record({
          scope: `${scope}:${tag}`,
          name: 'q2 lesson names flow',
          ok: false,
          detail: String(err && err.message ? err.message : err),
          shot: await shot('q2-lesson-names-error').catch(() => undefined),
        })
        caseProblems.push(`${tag}: ${String(err && err.message ? err.message : err)}`)
      } finally {
        await context.close().catch(() => {})
      }
    }
  }

  const ok = failedRows === 0 && totalRows > 0 && caseProblems.length === 0
  record({
    scope,
    name: 'lesson names aggregate',
    ok,
    detail: `rows=${totalRows} failed=${failedRows}${caseProblems.length ? ` | problems=${caseProblems.slice(0, 6).join(' ;; ')}` : ''}`,
  })
  return { totalRows, failedRows, problems: caseProblems, ok }
}

module.exports = { runQ2LessonNames, assertAllowedBaseUrl, normalizeVisibleText, extractSnapshotName, evaluateRows, isForbiddenCourseUrl, isAllowedNavigation, installGuard, FORBIDDEN_COURSE_IDS, STAGING_ORIGIN }
