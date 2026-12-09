'use strict'

const LOGIN_POST_PATHS = new Set(['/auth/test-login', '/login/test', '/api/users/login'])
const YOUTUBE_PLAYER_HOSTS = new Set(['www.youtube.com', 'www.youtube-nocookie.com'])
const YOUTUBE_PLAYER_PATHS = new Set(['/youtubei/v1/player', '/youtubei/v1/next', '/youtubei/v1/log_event'])
const PROGRESS_PATHS = new Set(['/api/progress-action', '/api/progress-position'])

// APIRequestContext shares browser cookies but does not infer a browser Origin.
// Never follow a redirect with that cookie jar, even to another same-origin path.
function sameOriginGet(origin, request) {
  const expected = new URL(origin).origin
  return async destination => {
    const url = new URL(destination, expected)
    if (url.origin !== expected || url.username || url.password) throw new Error('Foreign API destination refused')
    const response = await request.get(url.href, {headers: {Origin: expected}, maxRedirects: 0, timeout: 30000})
    if (response.status() >= 300 && response.status() < 400) throw new Error(`API redirect refused: HTTP ${response.status()}`)
    return response
  }
}

function safeId(value) {
  return /^[1-9]\d*$/.test(String(value)) && Number.isSafeInteger(Number(value)) && Number(value) > 0
}

function createPreviewProgressScope({baseUrl, target}) {
  const origin = new URL(baseUrl).origin
  const pages = new Map()
  const playbackPages = new Map()
  const runStep = async (permissions, page, {courseId, lessonId}, step) => {
    if (target !== 'staging' || !safeId(courseId) || !safeId(lessonId) || ['2', '17530', '17532'].includes(String(courseId))) {
      throw new Error('Preview progress requires a safe staging fixture')
    }
    if (permissions.has(page)) throw new Error('Preview progress scope already active')
    permissions.set(page, {context: page.context(), courseId: Number(courseId), lessonId: Number(lessonId)})
    try { return await step() } finally { permissions.delete(page) }
  }
  return {
    run: (page, fixture, step) => runStep(pages, page, fixture, step),
    runPlayback: (page, fixture, step) => runStep(playbackPages, page, fixture, step),
    async preparePlaybackDispatch(request, context, moduleScope) {
      try {
        const url = new URL(request.url())
        const page = request.frame().page()
        const fixture = playbackPages.get(page)
        if (target !== 'staging' || moduleScope !== 'preview-drafts' || request.method() !== 'POST' ||
            url.protocol !== 'https:' || url.port || url.username || url.password ||
            !YOUTUBE_PLAYER_HOSTS.has(url.hostname) || !YOUTUBE_PLAYER_PATHS.has(url.pathname) ||
            !fixture || fixture.context !== context || page.context() !== context) return false
        // Never forward authenticated app headers. Cookie overrides in route.continue
        // are ignored by Playwright, so credentialed external requests fail closed.
        const headers = await request.allHeaders()
        if (playbackPages.get(page) !== fixture || page.context() !== context) return false
        if (Object.entries(headers).some(([name, value]) => {
          const key = name.toLowerCase()
          return ['cookie', 'authorization', 'proxy-authorization'].includes(key) ||
            (key === 'origin' && value === origin)
        })) return false
        // Header inspection is asynchronous. Bind the final synchronous check to
        // this registration so cleanup or a replacement scope cannot grant dispatch.
        return () => playbackPages.get(page) === fixture && page.context() === context
      } catch { return false }
    },
    allows(request, context) {
      try {
        const url = new URL(request.url())
        const page = request.frame().page()
        const fixture = pages.get(page)
        if (target !== 'staging' || request.method() !== 'POST' || url.origin !== origin ||
            url.username || url.password || url.search || !PROGRESS_PATHS.has(url.pathname) ||
            !fixture || fixture.context !== context || page.context() !== context) return false
        const body = request.postDataJSON()
        if (body.courseId !== fixture.courseId || body.lessonId !== fixture.lessonId) return false
        // The module views a lesson; it never completes/undoes lessons or surveys.
        if (url.pathname === '/api/progress-action') return body.action === 'view'
        // The player capture clock sends epoch milliseconds; the endpoint also accepts ISO strings.
        const capturedMillis = typeof body.capturedAt === 'number' ? body.capturedAt :
          typeof body.capturedAt === 'string' ? Date.parse(body.capturedAt) : NaN
        return Number.isInteger(body.positionSeconds) && body.positionSeconds >= 0 &&
          Number.isFinite(capturedMillis) && Number.isFinite(new Date(capturedMillis).getTime())
      } catch { return false }
    },
  }
}

// Both production runner and offline tests install this same routing policy.
function createNetworkGuard({baseUrl, target, allowedProgressPositionPages, previewProgress, blocked}) {
  const origin = new URL(baseUrl).origin
  return async (context, scope) => {
    await context.route('**/*', async route => {
      const request = route.request()
      const method = request.method().toUpperCase()
      let url
      try { url = new URL(request.url()) } catch { return route.abort() }
      if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return route.continue()
      if (method === 'POST' && url.origin === origin && LOGIN_POST_PATHS.has(url.pathname)) return route.continue()
      if (target === 'staging' && method === 'POST' && url.origin === origin &&
          url.pathname === '/admin/api/users/login' && scope.startsWith('visual-baseline:admin:')) {
        const {isAllowedOrigin} = require('./visual-baseline.cjs')
        if (isAllowedOrigin(origin)) return route.continue()
      }
      const canDispatchPlayback = await previewProgress.preparePlaybackDispatch(request, context, scope)
      if (canDispatchPlayback && canDispatchPlayback()) return route.continue()
      if (previewProgress.allows(request, context)) return route.continue()
      if (target === 'staging' && method === 'POST' && url.origin === origin && url.pathname === '/api/progress-position') {
        try {
          const page = request.frame().page()
          if (page.context() === context && allowedProgressPositionPages.has(page)) return route.continue()
        } catch { /* Requests without a frame cannot inherit page permission. */ }
      }
      blocked.push(`${scope} ${method} ${url.pathname}`)
      return route.abort()
    })
  }
}

module.exports = {sameOriginGet, createPreviewProgressScope, createNetworkGuard}
