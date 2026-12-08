'use strict'

// Read-only browser proof. The caller installs the runner's shared write guard.
// A configured draft ID allows exclusion checks for a regular enrolled account;
// otherwise discover only drafts already readable by the target account.
async function runPreviewDrafts({browser, baseUrl, email, password, installNetworkGuard, record, note, courseId = process.env.PREVIEW_DRAFT_COURSE_ID, expectPreview = process.env.PREVIEW_DRAFT_EXPECT_VISIBLE}) {
  const origin = new URL(baseUrl).origin
  const context = await browser.newContext()
  await installNetworkGuard(context, 'preview-drafts')
  const page = await context.newPage()
  const report = (name, ok, detail) => record({scope: 'preview-drafts', name, ok, detail})
  try {
    await page.goto(`${origin}/login/test?next=/learn`, {waitUntil: 'networkidle'})
    await page.fill('input[name=email]', email)
    await page.fill('input[name=password]', password)
    await page.click('button[type=submit]')
    await page.waitForURL(url => url.pathname === '/learn')
    const response = await page.request.get(`${origin}/admin/api/courses?where[state][equals]=draft&limit=100&depth=0`)
    // Payload denies the whole collection when the authenticated account has no grants.
    if (!response.ok() && response.status() !== 403) throw new Error(`Draft discovery HTTP ${response.status()}`)
    const drafts = response.status() === 403 ? [] : (await response.json()).docs || []
    const draft = courseId ? drafts.find(doc => String(doc.id) === String(courseId)) : drafts[0]
    if (!draft && !courseId) {
      report('draft enrollment coverage', true, 'N/A/skip: target account has no readable draft enrollment; configure PREVIEW_DRAFT_COURSE_ID for regular learner exclusion proof')
      note('preview-drafts N/A/skip: no readable draft enrollment for target account')
      return {skipped: true, reason: 'target account has no readable draft enrollment'}
    }
    if (expectPreview !== undefined) report('expected draft visibility', Boolean(draft) === (String(expectPreview) === 'true'), `Expected visible=${expectPreview}; actual visible=${Boolean(draft)}`)
    const id = String(draft?.id ?? courseId)
    if (!/^\d+$/.test(id)) throw new Error('Invalid draft course ID')
    if (['17530', '17532'].includes(id)) throw new Error('Excluded course ID')
    const library = await page.locator('body').innerText()
    const libraryHasDraft = await page.locator(`a[href="/learn/${id}"], a[href^="/learn/${id}?"], a[href^="/learn/${id}/"]`).count() > 0
    const courseResponse = await page.goto(`${origin}/learn/${id}`, {waitUntil: 'networkidle'})
    if (draft) {
      report('permitted enrolled draft course', courseResponse.ok() && (await page.locator('body').innerText()).includes(draft.title) && library.includes(draft.title), 'Draft appears in library and course page')
      const lessonsResponse = await page.request.get(`${origin}/admin/api/lessons?where[course][equals]=${id}&depth=0&sort=position`)
      if (!lessonsResponse.ok()) throw new Error(`Lesson discovery HTTP ${lessonsResponse.status()}`)
      const lessonData = await lessonsResponse.json()
      if (!Array.isArray(lessonData?.docs)) throw new Error('Lesson discovery invalid docs response')
      const lessons = lessonData.docs
      const lesson = lessons.find(doc => doc.youtubeUrl)
      if (draft.format === 'video' && lesson) {
        await page.goto(`${origin}/learn/${id}?lesson=${lesson.id}`, {waitUntil: 'networkidle'})
        const iframe = page.locator('iframe[title^="נגן וידאו:"]')
        const activate = page.getByRole('button', {name: /לצפייה בשיעור/})
        const rendered = await iframe.count() > 0 || (await activate.isVisible() && await activate.isEnabled())
        report('draft video player renders', rendered, 'Video lesson shows iframe or enabled player activation control; no playback or writes attempted')
      } else report('draft video coverage', true, 'N/A/skip: draft enrollment has no visible video lesson')
    } else {
      const direct = await page.request.get(`${origin}/admin/api/courses/${id}`)
      report('regular learner draft exclusion', [403, 404].includes(direct.status()) && !libraryHasDraft && courseResponse.status() === 404, 'Configured draft is absent from REST and player')
    }
    if (draft) {
      for (const pathname of ['/courses/masa-banishima', '/courses', '/sitemap.xml']) {
        const response = await page.request.get(origin + pathname)
        const body = await response.text()
        report(`authenticated public exclusion ${pathname}`, response.status() < 500 && !body.includes(draft.title), `HTTP ${response.status()}; public navigation must remain baseline`)
      }
    }
    // Separate anonymous context prevents authenticated preview capability reaching public requests.
    const guest = await browser.newContext()
    try {
      await installNetworkGuard(guest, 'preview-drafts-guest')
      const publicPage = await guest.newPage()
      for (const collection of ['courses', 'lessons']) {
        const url = collection === 'courses' ? `${origin}/admin/api/courses/${id}` : `${origin}/admin/api/lessons?where[course][equals]=${id}`
        const res = await publicPage.request.get(url)
        const data = await res.json()
        report(`anonymous ${collection} exclusion`, [403, 404].includes(res.status()) || (res.ok() && Array.isArray(data.docs) && !data.docs.length), `HTTP ${res.status()}`)
      }
      await publicPage.goto(`${origin}/learn/${id}`, {waitUntil: 'networkidle'})
      report('anonymous course page excluded', new URL(publicPage.url()).pathname !== `/learn/${id}`, 'Guest is redirected to login')
    } finally {await guest.close()}
    return {skipped: false}
  } finally {await context.close()}
}
module.exports = {runPreviewDrafts}
