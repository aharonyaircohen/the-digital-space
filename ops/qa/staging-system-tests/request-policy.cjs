'use strict'
const { STAGING_ORIGIN } = require('./guard.cjs')
const LOGIN_PATHS = Object.freeze({ gate: '/_staging-gate/login', learner: '/api/users/login', admin: '/api/users/login', logout: '/api/users/logout' })
const COURSE_ASSETS = new Set(['design.css', 'hero.webp', 'mark.svg', 'fonts/journey-serif-latin.woff2', 'fonts/journey-sans.woff2', 'fonts/journey-sans-latin.woff2', 'fonts/journey-serif.woff2'].map(path => '/courses/masa-banishima/' + path))
const DOCUMENTS = new Set(['/', '/courses', '/water', '/systems', '/articles', '/about', '/learn', '/login', '/courses/masa-banishima', '/courses/masa-banishima/waitlist', '/learn/4', '/admin', '/admin/collections/courses', '/admin/collections/lessons', '/admin/collections/users', '/admin/collections/course-waitlist-entries'])
const ADMIN_READS = new Set(['/admin/api/users/me', '/admin/api/email-job-heartbeat', '/admin/api/course-overview'])
function requestDecision({ url, method, origin, loginScope = null, readScope = null, redirected = false, resourceType = null }) {
  if (origin !== STAGING_ORIGIN || typeof url !== 'string' || /[\\\s#]/.test(url)) return 'block'
  let target
  try { target = new URL(url) } catch { return 'block' }
  if (target.origin !== origin && resourceType === 'image' && ['GET', 'HEAD'].includes(method) && !redirected && target.protocol === 'https:' && !target.username && !target.password && !target.port && /^https:\/\/[^/]+\//.test(url)) {
    const host = target.hostname
    const allowed = ['images.unsplash.com', 'i.ytimg.com', 'img.youtube.com', 'gravatar.com'].includes(host) || /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+gravatar\.com$/.test(host)
    // Compare the raw authority too: reject normalized ports, escapes and aliases.
    if (allowed && url.startsWith('https://' + host + '/')) return 'read'
  }
  if (target.origin !== origin || target.username || target.password || !url.startsWith(origin + '/') || url.includes('/../') || url.includes('/./')) return 'block'
  const path = target.pathname
  if (path.includes('%') || path.includes('..')) return 'block'
  if (method === 'POST' && loginScope === 'gate' && !redirected && url === origin + LOGIN_PATHS.gate) return 'gate'
  if (method === 'POST' && !redirected && ['learner', 'admin', 'logout'].includes(loginScope) && url === origin + LOGIN_PATHS[loginScope]) return 'auth'
  if (!['GET', 'HEAD'].includes(method)) return 'block'
  // Reviewed startup dependencies: Payload identity and SELECT-only Admin summaries.
  if (readScope === 'admin' && url === origin + path && ADMIN_READS.has(path)) return 'read'
  // Lesson hydration reads existing placements; submitting answers is never allowed.
  if (readScope === 'learner' && path === '/admin/api/survey-placement-list') {
    const match = /^\?course=4&lesson=([1-9]\d*)$/.exec(target.search)
    if (match && Number.isSafeInteger(Number(match[1]))) return 'read'
  }
  // Only reviewed documents and inert static dependencies. No general API/read exemption.
  if (DOCUMENTS.has(path)) {
    if (!target.search) return 'read'
    let entries = [...target.searchParams]
    if (new Set(entries.map(([key]) => key)).size !== entries.length) return 'block'
    // Next Link prefetches these same reviewed pages; its cache key cannot choose a route.
    const rsc = entries.find(([key]) => key === '_rsc')
    if (rsc && !/^[a-zA-Z0-9_-]{1,128}$/.test(rsc[1])) return 'block'
    entries = entries.filter(([key]) => key !== '_rsc')
    if (!entries.length) return 'read'
    if (path === '/login' && entries.length === 1 && entries[0][0] === 'next' && entries[0][1] === '/learn') return 'read'
    if (path === '/learn/4' && entries.length === 1 && entries[0][0] === 'lesson' && /^[1-9]\d*$/.test(entries[0][1])) return 'read'
    if (path === '/courses/masa-banishima/waitlist' && entries.length === 1 && entries[0][0] === 'cohort' && /^[a-zA-Z0-9_-]{1,80}$/.test(entries[0][1])) return 'read'
    return 'block'
  }
  if (!url.includes('?') && (COURSE_ASSETS.has(path) || /^\/_next\/static\/[a-zA-Z0-9_()./-]+\.(?:js|css|json|woff2?|ttf|svg|png|jpe?g|webp|avif)$/.test(path) || /^\/(?:fonts|images)\/[a-zA-Z0-9_./-]+\.(?:woff2?|ttf|svg|png|jpe?g|webp|avif)$/.test(path) || path === '/favicon.ico')) return 'read'
  return 'block'
}
// Never expose a 3xx to the browser: routing may skip later redirect-chain hops.
async function handleRoute(route, { origin, loginScope, readScope }, onDenied) {
  try {
    const request = route.request()
    const decision = requestDecision({ url: request.url(), method: request.method(), origin, loginScope, readScope, redirected: Boolean(request.redirectedFrom()), resourceType: request.resourceType?.() })
    if (decision === 'block') { onDenied(request); return await route.abort() }
    const response = await route.fetch({ maxRedirects: 0, timeout: 30000 })
    if (decision === 'gate') {
      const headers = { ...response.headers() }
      if (response.status() !== 303 || !['/', origin + '/'].includes(headers.location)) {
        onDenied(); return await route.abort()
      }
      // Preserve the real gate cookies but finish the form navigation locally.
      // The runner explicitly navigates to the reviewed root after this response.
      delete headers.location
      delete headers['content-length']
      delete headers['content-encoding']
      headers['content-type'] = 'text/html; charset=utf-8'
      return await route.fulfill({ response, status: 200, headers, body: '' })
    }
    if (response.status() >= 300 && response.status() < 400) {
      onDenied(); return await route.abort()
    }
    return await route.fulfill({ response })
  } catch { onDenied(); await route.abort().catch(() => {}) }
}
module.exports = { LOGIN_PATHS, requestDecision, handleRoute }
