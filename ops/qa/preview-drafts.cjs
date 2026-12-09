'use strict'

const {sameOriginGet} = require('./preview-drafts-network.cjs')
const {withProgressResponse, exercisePreviewPlayback} = require('./preview-drafts-playback.cjs')
const PUBLIC_PATHS = ['/courses/masa-banishima', '/courses', '/sitemap.xml']

async function checkPublicExclusions({get, origin, id, title, label, report}) {
  for (const pathname of PUBLIC_PATHS) {
    const response = await get(origin + pathname)
    const body = await response.text()
    // Catalog/sitemap are absent in some deployments. A redirect, auth error or
    // server error must never masquerade as proof that draft content is hidden.
    const statusOk = response.status() === 200 || (pathname !== '/courses/masa-banishima' && response.status() === 404)
    const hasIdLink = new RegExp(`/learn/${id}(?:[/?#"'\\s<]|$)`).test(body)
    report(`${label} public exclusion ${pathname}`, Boolean(title) && statusOk && !body.includes(title) && !hasIdLink,
      `HTTP ${response.status()}; draft title and learner link excluded${title ? '' : '; missing PREVIEW_DRAFT_COURSE_TITLE'}`)
  }
}

// Only the selected staging fixture may write, through the caller's page-scoped
// guard, while the real player save/restore step runs. Public checks are read-only.
async function runPreviewDrafts({browser, baseUrl, email, password, installNetworkGuard, record, note, withProgress, withPlayback,
  courseId = process.env.PREVIEW_DRAFT_COURSE_ID, expectPreview = process.env.PREVIEW_DRAFT_EXPECT_VISIBLE,
  courseTitle = process.env.PREVIEW_DRAFT_COURSE_TITLE}) {
  const origin = new URL(baseUrl).origin
  const context = await browser.newContext({serviceWorkers: 'block'})
  const report = (name, ok, detail, status) => record({scope: 'preview-drafts', name, ok, detail, ...(status ? {status} : {})})
  try {
    await installNetworkGuard(context, 'preview-drafts')
    const page = await context.newPage()
    const get = sameOriginGet(origin, page.request)
    await page.goto(`${origin}/login/test?next=/learn`, {waitUntil: 'networkidle'})
    await page.fill('input[name=email]', email)
    await page.fill('input[name=password]', password)
    await page.click('button[type=submit]')
    await page.waitForURL(url => url.pathname === '/learn')
    const response = await get(`${origin}/admin/api/courses?where[state][equals]=draft&limit=100&depth=0`)
    if (!response.ok() && response.status() !== 403) throw new Error(`Draft discovery HTTP ${response.status()}`)
    const drafts = response.status() === 403 ? [] : (await response.json()).docs
    if (!Array.isArray(drafts)) throw new Error('Draft discovery invalid docs response')
    const draft = courseId ? drafts.find(doc => String(doc.id) === String(courseId)) : drafts[0]
    if (!draft && !courseId) {
      report('draft enrollment coverage', true, 'N/A/skip: target account has no readable draft enrollment; configure PREVIEW_DRAFT_COURSE_ID for regular learner exclusion proof')
      note('preview-drafts N/A/skip: no readable draft enrollment for target account')
      return {skipped: true, reason: 'target account has no readable draft enrollment'}
    }
    if (expectPreview !== undefined) report('expected draft visibility', Boolean(draft) === (String(expectPreview) === 'true'), `Expected visible=${expectPreview}; actual visible=${Boolean(draft)}`)
    const id = String(draft?.id ?? courseId)
    if (!/^[1-9]\d*$/.test(id) || Number(id) <= 0 || !Number.isSafeInteger(Number(id))) throw new Error('Invalid draft course ID')
    if (['2', '17530', '17532'].includes(id)) throw new Error('Excluded course ID')
    const title = draft?.title || courseTitle
    const library = await page.locator('body').innerText()
    const libraryHasDraft = await page.locator(`a[href="/learn/${id}"], a[href^="/learn/${id}?"], a[href^="/learn/${id}/"]`).count() > 0

    // Run these for BOTH learner branches, before playback can fail.
    await checkPublicExclusions({get, origin, id, title, label: 'authenticated', report})
    const guest = await browser.newContext({serviceWorkers: 'block'})
    try {
      await installNetworkGuard(guest, 'preview-drafts-guest')
      const publicPage = await guest.newPage()
      const guestGet = sameOriginGet(origin, publicPage.request)
      await checkPublicExclusions({get: guestGet, origin, id, title, label: 'anonymous', report})
      for (const collection of ['courses', 'lessons']) {
        const url = collection === 'courses' ? `${origin}/admin/api/courses/${id}` : `${origin}/admin/api/lessons?where[course][equals]=${id}`
        const res = await guestGet(url)
        const data = await res.json()
        report(`anonymous ${collection} exclusion`, [403, 404].includes(res.status()) || (res.ok() && Array.isArray(data.docs) && !data.docs.length), `HTTP ${res.status()}`)
      }
      await publicPage.goto(`${origin}/learn/${id}`, {waitUntil: 'networkidle'})
      report('anonymous course page excluded', new URL(publicPage.url()).pathname.startsWith('/login'), 'Guest is redirected to login')
    } finally {await guest.close()}

    const direct = await get(`${origin}/admin/api/courses/${id}`)
    if (!draft) {
      const courseResponse = await page.goto(`${origin}/learn/${id}`, {waitUntil: 'networkidle'})
      report('regular learner draft exclusion', [403, 404].includes(direct.status()) && !libraryHasDraft && courseResponse.status() === 404, 'Configured draft is absent from REST and player')
      return {skipped: false}
    }
    const course = direct.ok() ? await direct.json() : null
    report('permitted draft course REST', direct.status() === 200 && String(course?.id) === id && course?.state === 'draft', `Course REST HTTP ${direct.status()}`)
    const lessonsResponse = await get(`${origin}/admin/api/lessons?where[course][equals]=${id}&depth=0&sort=position`)
    if (!lessonsResponse.ok()) throw new Error(`Lesson discovery HTTP ${lessonsResponse.status()}`)
    const lessonData = await lessonsResponse.json()
    if (!Array.isArray(lessonData?.docs)) throw new Error('Lesson discovery invalid docs response')
    const lesson = lessonData.docs.find(doc => doc.youtubeUrl)
    if (draft.format !== 'video' || !lesson) throw new Error('Configured preview fixture has no visible video lesson')
    if (!/^[1-9]\d*$/.test(String(lesson.id)) || Number(lesson.id) <= 0) throw new Error('Invalid draft lesson ID')
    if (!courseId) throw new Error('Explicit PREVIEW_DRAFT_COURSE_ID is required for progress')
    if (!withProgress || !withPlayback) throw new Error('Preview progress and playback scopes are required for playback')
    let playbackResult
    await withProgress(page, {courseId: id, lessonId: lesson.id}, async () => {
      let courseResponse
      await withProgressResponse(page, {origin, pathname: '/api/progress-action', courseId: id, lessonId: lesson.id, accepts: body => body.action === 'view'}, async () => {
        courseResponse = await page.goto(`${origin}/learn/${id}?lesson=${lesson.id}`, {waitUntil: 'networkidle'})
      })
      report('permitted enrolled draft course', courseResponse.ok() && (await page.locator('body').innerText()).includes(draft.title) && library.includes(draft.title), 'Draft appears in library and selected course page; lesson view saved')
      playbackResult = await withPlayback(page, {courseId: id, lessonId: lesson.id},
        () => exercisePreviewPlayback({page, origin, courseId: id, lessonId: lesson.id, report}))
      // Stop any periodic/page-hide flush before the scoped permission closes.
      await page.goto('about:blank')
    })
    return {skipped: false, ...(playbackResult || {})}
  } finally {await context.close()}
}
module.exports = {runPreviewDrafts, checkPublicExclusions}
