// Separate staging-only admin identity. No credentials enter process.env or reports.
'use strict'
const fs = require('node:fs')
const { parseEnv } = require('node:util')
const ADMIN_ENV_FILE = '/srv/ops/secrets/portal-staging-admin-qa.env'

function loadAdminCredentials({ target, baseUrl, checkRequest, fileSystem = fs }) {
  // Gate before opening the file, including for loopback fixtures.
  if (!checkRequest({ target, baseUrl }).ok) return { ok: false, reason: 'admin-origin-refused' }
  let fd
  try {
    fd = fileSystem.openSync(ADMIN_ENV_FILE, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
    const stat = fileSystem.fstatSync(fd)
    if (!stat.isFile() || stat.uid !== 0 || (stat.mode & 0o777) !== 0o600 || stat.nlink !== 1) {
      return { ok: false, reason: 'admin-credentials-file-unsafe' }
    }
    const values = parseEnv(fileSystem.readFileSync(fd, 'utf8'))
    const email = values.STAGING_ADMIN_QA_EMAIL
    const password = values.STAGING_ADMIN_QA_PASSWORD
    if (!email || !password || !email.trim() || !password.trim()) return { ok: false, reason: 'admin-credentials-missing' }
    return { ok: true, email, password }
  } catch {
    return { ok: false, reason: 'admin-credentials-unavailable' }
  } finally {
    if (fd !== undefined) { try { fileSystem.closeSync(fd) } catch { /* No raw filesystem errors escape. */ } }
  }
}

function adminIdentity(body, expectedEmail) {
  const user = body && body.user
  if (!user || String(user.email || '').toLowerCase() !== String(expectedEmail).toLowerCase() ||
      user.role !== 'admin' || user.disabled !== false || user.testUser !== true) return { ok: false }
  // Display values exist only in the caller's context until masked capture returns.
  return { ok: true, sensitiveValues: [user.email, user.name, user.firstName, user.lastName].filter((value) => typeof value === 'string' && value.trim()) }
}

async function loginAdmin({ ctx, baseOrigin, credentials, checkRequest, navigateSafely, requestWithSafeRedirects, scope, note }) {
  if (!checkRequest({ target: 'staging', baseUrl: baseOrigin }).ok || !credentials.ok) throw new Error('admin-login-refused')
  let page
  try {
    page = await ctx.newPage()
    await navigateSafely(page, ctx.request, baseOrigin + '/admin/login', baseOrigin, scope, note)
    // Browser fetch traverses the same guard as all other requests. Only a status
    // escapes this callback; response body/token/headers never leave the browser.
    const status = await page.evaluate(async ({ email, password }) => {
      try {
        const response = await fetch('/admin/api/users/login', {
          method: 'POST', credentials: 'same-origin', redirect: 'error',
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }),
        })
        return response.status
      } catch { return 0 }
    }, { email: credentials.email, password: credentials.password })
    if (status !== 200) throw new Error('admin-login-refused')
    const result = await requestWithSafeRedirects(ctx.request, baseOrigin + '/admin/api/users/me', baseOrigin)
    if (!result.ok || result.status !== 200 || result.url !== baseOrigin + '/admin/api/users/me') throw new Error('admin-identity-refused')
    const identity = adminIdentity(await result.response.json(), credentials.email)
    if (!identity.ok) throw new Error('admin-identity-refused')
    return identity
  } catch {
    // Do not propagate Playwright errors containing evaluated credential arguments.
    throw new Error('admin-login-refused')
  } finally {
    if (page) await page.close().catch(() => {})
  }
}
// Browser-side geometry only: never return course titles, links or cell values.
function inspectOverviewInPage() {
  const fields = document.querySelectorAll('[data-course-overview="compact"]')
  if (fields.length !== 1) return { ok: false, present: false }
  const el = fields[0]
  const rect = el.getBoundingClientRect()
  const parent = el.parentElement.getBoundingClientRect()
  const style = window.getComputedStyle(el)
  const contained = rect.width > 0 && rect.left >= parent.left - 1 && rect.right <= parent.right + 1
  const scrollable = style.overflowX === 'auto' || style.overflowX === 'scroll'
  const keyboardReachable = el.tabIndex >= 0
  const table = el.querySelector('table')
  const columns = table ? table.querySelectorAll('thead th[scope="col"]').length : 0
  const ready = el.getAttribute('aria-busy') !== 'true' && !el.querySelector('[role="alert"], [role="status"]')
  return { ok: contained && scrollable && keyboardReachable && ready && (!table || columns === 10),
    present: true, contained, scrollable, keyboardReachable, ready, columns,
    clientWidth: el.clientWidth, scrollWidth: el.scrollWidth }
}

module.exports = { ADMIN_ENV_FILE, loadAdminCredentials, adminIdentity, loginAdmin, inspectOverviewInPage }
