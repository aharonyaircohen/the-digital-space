'use strict'
const { STAGING_ORIGIN } = require('./guard.cjs')
const LOGIN_PATHS = Object.freeze({ gate: '/_staging-gate/login', learner: '/api/users/login', admin: '/api/users/login', logout: '/api/users/logout' })
const COURSE_ASSETS = new Set(['design.css', 'hero.webp', 'mark.svg', 'fonts/journey-serif-latin.woff2', 'fonts/journey-sans.woff2', 'fonts/journey-sans-latin.woff2', 'fonts/journey-serif.woff2'].map(path => '/courses/masa-banishima/' + path))
const DOCUMENTS = new Set(['/', '/courses', '/water', '/systems', '/articles', '/about', '/learn', '/login', '/courses/masa-banishima', '/courses/masa-banishima/waitlist', '/learn/4', '/admin', '/admin/collections/courses', '/admin/collections/lessons', '/admin/collections/users', '/admin/collections/course-waitlist-entries'])
const ADMIN_READS = new Set(['/admin/api/users/me', '/admin/api/email-job-heartbeat', '/admin/api/course-overview'])
const ADMIN_PAGES = new Set(['/admin/students', '/admin/waitlist-conversion'])
const ADMIN_COLLECTION_READS = new Set(['/admin/api/courses', '/admin/api/users', '/admin/api/course-waitlist-entries'])
function adminReadQueryAllowed(params) {
  const entries = [...params]
  if (new Set(entries.map(([key]) => key)).size !== entries.length) return false
  return entries.every(([key, value]) => {
    if (['depth', 'limit', 'page'].includes(key)) return /^(?:0|[1-9]\d{0,5})$/.test(value)
    if (key === 'draft') return ['true', 'false'].includes(value)
    if (key === 'sort') return /^-?[a-zA-Z][a-zA-Z0-9_.]{0,79}$/.test(value)
    // Payload collection filters select records; no arbitrary operation parameters.
    if (/^where(?:\[(?:and|or)\]\[\d{1,2}\])?\[[a-zA-Z][a-zA-Z0-9_.]{0,79}\]\[(?:equals|not_equals|in|not_in|contains|like|exists|greater_than|greater_than_equal|less_than|less_than_equal)\]$/.test(key)) {
      return value.length > 0 && value.length <= 1024 && !/[\u0000-\u001f\u007f]/.test(value)
    }
    return false
  })
}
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
  // URL parsing removes encoded dot segments; reject any normalized raw path.
  const rawPath = url.slice(origin.length).split('?')[0]
  if (rawPath !== path) return 'block'
  // Decode only bracket escapes for static route names, never URL separators.
  const staticPath = path.startsWith('/_next/static/') ? path.replace(/%5[bd]/gi, match => match.toLowerCase() === '%5b' ? '[' : ']') : path
  // Next catch-all names contain three dots inside a complete bracket segment.
  const safetyPath = path.startsWith('/_next/static/') ? staticPath.split('/').map(segment => /^(?:\[\.\.\.[a-zA-Z0-9_]+\]|\[\[\.\.\.[a-zA-Z0-9_]+\]\])$/.test(segment) ? 'route' : segment).join('/') : path
  if (staticPath.includes('%') || safetyPath.includes('..') || /[\u0000-\u001f\u007f]/.test(url)) return 'block'
  if (method === 'POST' && loginScope === 'gate' && !redirected && url === origin + LOGIN_PATHS.gate) return 'gate'
  if (method === 'POST' && !redirected && ['learner', 'admin', 'logout'].includes(loginScope) && url === origin + LOGIN_PATHS[loginScope]) return 'auth'
  if (!['GET', 'HEAD'].includes(method)) return 'block'
  // Admin-only page prefetches and Payload collection reads never permit HEAD or mutations.
  if (method === 'GET' && readScope === 'admin') {
    if (ADMIN_PAGES.has(path)) {
      const entries = [...target.searchParams]
      return entries.length === 0 || (entries.length === 1 && entries[0][0] === '_rsc' &&
        /^[a-zA-Z0-9_-]{1,128}$/.test(entries[0][1])) ? 'read' : 'block'
    }
    if (ADMIN_COLLECTION_READS.has(path)) return adminReadQueryAllowed(target.searchParams) ? 'read' : 'block'
  }
  // Reviewed startup dependencies: Payload identity and SELECT-only Admin summaries.
  if (readScope === 'admin' && url === origin + path && ADMIN_READS.has(path)) return 'read'
  // Lesson hydration reads existing placements; submitting answers is never allowed.
  if (readScope === 'learner' && path === '/admin/api/survey-placement-list') {
    const match = /^\?course=4&lesson=([1-9]\d*)$/.exec(target.search)
    if (match && Number.isSafeInteger(Number(match[1]))) return 'read'
  }
  // Public article images only: one filename, no nested paths or arbitrary API reads.
  if (/^\/admin\/api\/site-article-media\/file\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.(?:png|jpe?g|webp|avif|gif)$/i.test(path)) {
    const entries = [...target.searchParams]
    if (new Set(entries.map(([key]) => key)).size !== entries.length) return 'block'
    if (entries.every(([key, value]) => key === 'prefix' && value === 'articles')) return 'read'
    return 'block'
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
  if (!url.includes('?') && (COURSE_ASSETS.has(path) || /^\/_next\/static\/[a-zA-Z0-9_()./\[\]-]+\.(?:js|css|json|woff2?|ttf|svg|png|jpe?g|webp|avif)$/.test(staticPath) || /^\/(?:fonts|images)\/[a-zA-Z0-9_./-]+\.(?:woff2?|ttf|svg|png|jpe?g|webp|avif)$/.test(path) || path === '/favicon.ico')) return 'read'
  return 'block'
}
// Never expose a 3xx to the browser: routing may skip later redirect-chain hops.
async function handleRoute(route, { origin, loginScope, readScope }, onDenied) {
  try {
    const request = route.request()
    const decision = requestDecision({ url: request.url(), method: request.method(), origin, loginScope, readScope, redirected: Boolean(request.redirectedFrom()), resourceType: request.resourceType?.() })
    if (decision === 'block') { onDenied(request); return await route.abort() }
    // Chromium attaches navigation cookies after interception. Leave Cookie
    // absent when allHeaders omits it so route.fetch uses this BrowserContext's
    // URL-scoped cookie jar; an explicit empty header would erase the session.
    const headers = await request.allHeaders()
    // route.fetch uses Node transport before Chromium adds Fetch Metadata.
    // Restore it only after verifying the destination is this exact origin.
    const headerNames = new Set(Object.keys(headers).map(name => name.toLowerCase()))
    if (new URL(request.url()).origin === origin && !headerNames.has('sec-fetch-site')) {
      headers['sec-fetch-site'] = 'same-origin'
      if (!headerNames.has('sec-fetch-mode')) headers['sec-fetch-mode'] = request.isNavigationRequest?.() ? 'navigate' : 'cors'
      if (!headerNames.has('sec-fetch-dest')) headers['sec-fetch-dest'] = request.resourceType?.() || 'empty'
    }
    const response = await route.fetch({ headers, maxRedirects: 0, timeout: 30000 })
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
