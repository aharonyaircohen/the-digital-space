'use strict'
const assert = require('node:assert/strict')

const fs = require('node:fs/promises')
const path = require('node:path')
const monacoPackage = path.resolve(path.dirname(require.resolve('cms-qa-monaco')), '../../../package.json')
const monacoVersion = require(monacoPackage).version
const monacoRoot = path.join(path.dirname(monacoPackage), 'min', 'vs')

// Payload relationships POST serialized query parameters with an explicit GET
// override. Convert those reads to actual GETs; never send a write to the app.
function payloadRead(request, origin) {
  const url = new URL(request.url())
  if (url.origin !== origin) return null
  if (request.headers()['x-payload-http-method-override'] && request.headers()['x-payload-http-method-override'] !== 'GET') return null
  if (['GET', 'HEAD'].includes(request.method())) return {}
  if (request.method() !== 'POST' || request.headers()['x-payload-http-method-override'] !== 'GET' ||
      !/^\/admin\/api\/(?:users|courses|lessons|surveys|survey-revisions|survey-assignments)$/.test(url.pathname)) return null
  const query = request.postDataJSON()
  if (!query || Array.isArray(query) || typeof query !== 'object') return null
  for (const [key, value] of Object.entries(query)) {
    if (!/^(?:depth|draft|limit|page|sort|locale|fallback-locale|select|where|joins)(?:\[[^\]\r\n]+\])*$/.test(key) ||
        !['string', 'number', 'boolean'].includes(typeof value)) return null
    url.searchParams.append(key, String(value))
  }
  const headers = {...request.headers()}
  for (const name of ['content-type', 'content-length', 'x-payload-http-method-override']) delete headers[name]
  return {url:url.href, method:'GET', postData:'', headers}
}

// Payload's unchanged JSON field loads Monaco from this pinned CDN URL. Serve
// the exact installed dependency bytes locally, including workers/CSS/fonts;
// do not grant any external network access or replace the editor with a stub.
async function localMonaco(route) {
  const request = route.request(), url = new URL(request.url())
  const prefix = `/npm/monaco-editor@${monacoVersion}/min/vs/`
  if (!['GET', 'HEAD'].includes(request.method()) || url.origin !== 'https://cdn.jsdelivr.net' || !url.pathname.startsWith(prefix) || url.search) return false
  const relative = decodeURIComponent(url.pathname.slice(prefix.length))
  if (!relative || relative.split('/').some(part => !part || part === '.' || part === '..') || relative.includes('\\')) return false
  const file = path.resolve(monacoRoot, relative)
  if (!file.startsWith(monacoRoot + path.sep)) return false
  const contentType = {'.js':'text/javascript', '.css':'text/css', '.json':'application/json', '.ttf':'font/ttf'}[path.extname(file)] || 'application/octet-stream'
  await route.fulfill({status:200, contentType, body:await fs.readFile(file), headers:{'access-control-allow-origin':'*'}})
  return true
}

function tableStateRead(request, origin, fixture) {
  if (!fixture || request.method() !== 'POST' || request.headers()['next-action'] !== fixture.tableStateActionId) return false
  const url = new URL(request.url())
  if (url.origin !== origin) return false
  const parents = [
    ['courses', fixture.courseId], ['lessons', fixture.lessonId],
    ['courses', fixture.controlCourseId], ['lessons', fixture.controlLessonId],
  ]
  const match = parents.find(([collection, id]) => Number.isSafeInteger(id) && url.pathname === `/admin/collections/${collection}/${id}`)
  if (!match) return false
  const [parent, parentId] = match
  const body = request.postDataJSON()
  if (!Array.isArray(body) || body.length !== 1) return false
  const item = body[0], args = item?.args
  if (!args || item.name !== 'table-state' || item.locale !== '$undefined') return false
  const expected = {
    fallbackLocale:false, collectionSlug:'survey-assignments', columns:'$undefined', data:'$undefined',
    enableRowSelections:false, orderableFieldName:'$undefined',
    parent:{id:parentId, collectionSlug:parent, joinPath:'surveyAssignments'},
    query:{limit:10, sort:'$undefined', where:{[parent === 'courses' ? 'course' : 'lesson']:{equals:parentId}}},
    renderRowTypes:false, tableAppearance:'condensed',
  }
  // Match the complete decoded action, not merely its name or HTTP method.
  const {isDeepStrictEqual} = require('node:util')
  return isDeepStrictEqual(item, {name:'table-state', args:expected, locale:'$undefined'})
}

async function guardedRoute(route, origin, fixture) {
  try {
    if (await localMonaco(route)) return
    const options = payloadRead(route.request(), origin) || (tableStateRead(route.request(), origin, fixture) ? {} : null)
    if (!options) return await route.abort()
    // Buffer owned reads and stop redirects before Chromium can follow them.
    const response = await route.fetch({...options, maxRedirects:0, timeout:60000})
    if (response.status() >= 300 && response.status() < 400) return await route.abort()
    await route.fulfill({response})
  } catch {await route.abort().catch(() => {})}
}

function watchRuntime(page) {
  let errors = 0
  page.on('pageerror', () => {errors++})
  page.on('response', response => {if (response.status() >= 500) errors++})
  page.on('console', message => {
    // Deliberately blocked writes/prefetches are network diagnostics, not React
    // hydration failures. Never retain console text containing private sessions.
    if (message.type() === 'error' && /hydrat|server.rendered|did not match|Minified React error #(?:418|419|421|422|423|425)/i.test(message.text())) errors++
  })
  return () => assert.equal(errors, 0, 'page runtime/hydration errors')
}

async function waitForReady(page, role, theme) {
  if (role === 'admin') {
    await page.locator('.nav--nav-hydrated').waitFor({state: 'attached'})
    await page.waitForFunction(() => [...document.querySelectorAll('.field-type.json')].filter(field => field.getBoundingClientRect().height > 0).every(field => field.querySelector('.monaco-editor')))
  }
  else await page.locator('[data-site-header] button[aria-haspopup="menu"]:not([disabled])').first().waitFor({state: 'attached'})
  await page.waitForFunction(mode => {
    const root = document.documentElement
    return (root.hasAttribute('data-dark') ? 'dark' : root.hasAttribute('data-light') ? 'light' : root.getAttribute('data-theme')) === mode
  }, theme)
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
}

// Executed in the page. A bounding box alone includes invisible Payload mobile
// navigation and zero-height selection bars. They paint nothing; do not call
// them form overflow. Document scrollWidth is still checked independently.
function layoutSnapshot() {
  const outsideTables = [...document.querySelectorAll('body *')].filter(element => {
    const box = element.getBoundingClientRect()
    if (!box.width || !box.height || (box.left >= -2 && box.right <= innerWidth + 2) || element.closest('.table')) return false
    for (let ancestor = element; ancestor; ancestor = ancestor.parentElement) {
      const style = getComputedStyle(ancestor)
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse' || Number(style.opacity) === 0) return false
    }
    return true
  }).map(element => {
    const box = element.getBoundingClientRect()
    return {tag:element.tagName, className:element.className, left:box.left, right:box.right, width:box.width, height:box.height}
  })
  return {rtl: document.documentElement.dir, overflow: document.documentElement.scrollWidth > innerWidth + 2,
    scrollWidth: document.documentElement.scrollWidth, outsideTables:outsideTables.length, outsideTableBoxes:outsideTables}
}

function assertNativeOverflow(layout, control, width, kind = 'list') {
  assert(control.scrollWidth > width + 2, 'existing Payload table control must reproduce overflow')
  assert.equal(layout.scrollWidth, control.scrollWidth, 'native Payload baseline width')
  // Compare exact native list-bar or document-metadata geometry. Form controls
  // have their own unassigned native Course/Lesson control: the existing RTL
  // Lexical measurement node is not a new placement overflow. No Phase3 field
  // or arbitrary descendant may be excused by the baseline.
  for (const box of layout.outsideTableBoxes) {
    assert((kind === 'list' ? ['DIV'] : ['UL','LI','P']).includes(box.tag), 'native Payload overflow element')
    const nativeClasses = kind === 'list' ? ['collection-list__list-selection'] : ['doc-controls__meta', 'doc-controls__list-item doc-controls__value-wrap', 'doc-controls__value']
    assert(nativeClasses.includes(box.className), 'only unchanged native Payload overflow may match the control')
  }
  assert.deepEqual(layout.outsideTableBoxes, control.outsideTableBoxes, 'overflow outside native tables must equal unchanged native control')
}

module.exports = {guardedRoute, watchRuntime, waitForReady, layoutSnapshot, assertNativeOverflow, payloadRead, tableStateRead}
