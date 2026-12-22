import {safePublicImage} from '../site/social-image.ts'
import assert from 'node:assert/strict'
import {readdir, readFile, access} from 'node:fs/promises'
import {resolve, relative} from 'node:path'
import {pathToFileURL} from 'node:url'
import {createHash} from 'node:crypto'
import {Window} from 'happy-dom'
import sharp from 'sharp'
import {publicRoutePolicies, routePolicyFor} from '../site/public-route-policy.ts'

export function normalizedRoute(file) {
  const parts = file.replaceAll('\\', '/').replace(/^app\//, '').split('/').filter(part => !/^\(.+\)$/.test(part))
  if (/^(page|route)\.[jt]sx?$/.test(parts.at(-1))) parts.pop()
  return '/' + parts.join('/')
}
export async function discoverRoutes(root = process.cwd()) {
  const found = []
  async function walk(dir) {
    for (const entry of await readdir(dir, {withFileTypes: true})) {
      if (entry.name.startsWith('_') || entry.name.startsWith('.')) continue
      const file = resolve(dir, entry.name)
      if (entry.isDirectory()) await walk(file)
      else if (/^(page|route)\.[jt]sx?$/.test(entry.name)) {
        // Include POST-only handlers too: adding GET later cannot escape discovery.
        found.push({template: normalizedRoute(relative(root, file)), file: relative(root, file)})
      }
    }
  }
  await walk(resolve(root, 'app'))
  return found
}
export function assertRouteCoverage(discovered, policies = publicRoutePolicies, built = []) {
  const registry = new Set(policies.map(p => p.template))
  const files = new Set(discovered.map(p => p.template))
  for (const route of discovered) assert.ok(registry.has(route.template), 'Unclassified route: ' + route.template)
  const special = new Set(['/robots.txt', '/sitemap.xml', '/icon.svg'])
  for (const entry of policies) assert.ok(files.has(entry.template) || special.has(entry.template), 'Stale registry policy: ' + entry.template)
  if (built.length) for (const route of discovered) assert.ok(built.includes(route.template), 'Source route absent from production build: ' + route.template)
  for (const template of built) {
    if (['/_not-found', '/_global-error', '/_error', '/_app', '/_document'].includes(template)) continue
    assert.ok(registry.has(template), 'Unclassified build route: ' + template)
  }
}
export async function buildRoutes(dist) {
  const paths = JSON.parse(await readFile(resolve(dist, 'server/app-paths-manifest.json'), 'utf8'))
  const routes = new Set(Object.keys(paths).map(key => normalizedRoute('app' + key.replace(/\/(page|route)$/, '/$1.tsx'))))
  const manifest = JSON.parse(await readFile(resolve(dist, 'routes-manifest.json'), 'utf8'))
  for (const item of [...manifest.staticRoutes, ...manifest.dynamicRoutes]) routes.add(item.page)
  return [...routes]
}
const required = ['og:title', 'og:description', 'og:image', 'og:url', 'og:type', 'og:locale', 'twitter:card', 'twitter:title', 'twitter:description', 'twitter:image']
export function parseSocial(html, headOnly = false) {
  const window = new Window()
  const document = new window.DOMParser().parseFromString(html, 'text/html')
  const scope = headOnly ? document.head : document
  const tags = {}
  for (const name of required) {
    const values = [...scope.querySelectorAll('meta')].filter(meta => (meta.getAttribute('property') || meta.getAttribute('name')) === name).map(meta => meta.getAttribute('content'))
    assert.equal(values.length, 1, name + ': require exactly one rendered tag')
    assert.ok(values[0]?.trim(), name + ': blank')
    tags[name] = values[0]
  }
  const canonicals = [...scope.querySelectorAll('link[rel="canonical"]')]
  assert.equal(canonicals.length, 1, 'one canonical')
  tags.canonical = canonicals[0].getAttribute('href')
  tags.imageWidth = document.querySelector('meta[property="og:image:width"]')?.getAttribute('content')
  tags.imageHeight = document.querySelector('meta[property="og:image:height"]')?.getAttribute('content')
  tags.publishedTime = document.querySelector('meta[property="article:published_time"]')?.getAttribute('content')
  tags.robots = [...document.querySelectorAll('meta[name="robots"]')].map(m => m.getAttribute('content')).join(',')
  return tags
}
export function assertSocial(html, expected, origin, headOnly = false) {
  const tags = parseSocial(html, headOnly)
  assert.equal(tags['og:locale'], 'he_IL')
  assert.equal(tags['twitter:card'], 'summary_large_image')
  assert.ok(['website', 'article'].includes(tags['og:type']))
  for (const key of ['title', 'description', 'image']) assert.equal(tags['og:' + key], tags['twitter:' + key], key + ' parity')
  assert.equal(tags.canonical, tags['og:url'])
  assert.equal(new URL(tags.canonical).href, new URL(expected.path.split('?')[0], origin).href)
  for (const key of ['og:url', 'og:image']) {
    const url = new URL(tags[key])
    assert.ok(url.protocol === 'https:' || url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname))
    assert.ok(!url.username && !url.password && !url.hash)
    assert.doesNotMatch(url.search, /token|signature|secret|credential|expires/i)
    if (key==='og:url')assert.equal(url.search,'','canonical has no query state')
  }
  assert.ok(safePublicImage(tags['og:image'],origin),'approved public social image policy')
  if (expected.expectedImage) assert.equal(tags['og:image'],new URL(expected.expectedImage,origin).href,expected.path+': content image parity')
  if (expected.expectedPublishedTime) assert.equal(tags.publishedTime, expected.expectedPublishedTime)
  for (const value of Object.values(tags)) assert.doesNotMatch(value || '', /undefined|\[object Object\]|<\/?(?:p|script|div)\b|placeholder/i)
  if (expected.expectedDescription) assert.equal(tags['og:description'], expected.expectedDescription, expected.path + ': content description parity')
  if (expected.expectedTitle) assert.ok(tags['og:title'].includes(expected.expectedTitle), expected.path + ': content title parity')
  if (expected.noindex) assert.match(tags.robots, /noindex/)
  if (expected.path.startsWith('/articles/')) assert.equal(tags['og:type'], 'article')
  if (expected.path === '/systems/manual-ro-vortex') {
    assert.equal(new URL(tags['og:image']).pathname, '/images/systems/manual-ro-vortex-hero-v3.jpg')
    assert.match(tags['og:description'], /מערכת הדגמה/)
    assert.match(tags['og:description'], /כהדגמה של רעיון ולא כמוצר מאושר/)
  }
  return tags
}
export function assertExcludedResponse(entry, status, contentType = '') {
  if (entry.kind === 'protected') assert.ok([301, 302, 303, 307, 308, 401, 403, 404].includes(status), entry.template + ': protected route returned public success')
  else if (entry.kind === 'disabled') assert.equal(status, 404, entry.template)
  else if (entry.kind === 'non-html') assert.ok(status >= 300 || !contentType.includes('text/html'), entry.template + ': unexpected HTML GET')
}
// Action endpoints are not indexable public pages; never relax assertSocial for them.
export async function assertTokenizedResponse(response, path) {
  assert.equal(response.status, 400, path + ': unsigned action must reject missing token')
  assert.match(response.headers.get('content-type') || '', /text\/html/)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer')
  assert.match(response.headers.get('x-robots-tag') || '', /noindex/)
  const html = await response.text()
  const window = new Window()
  const document = new window.DOMParser().parseFromString(html, 'text/html')
  assert.ok(document.querySelector('title')?.textContent.trim(), path + ': clean error title')
  assert.ok(document.querySelector('h1')?.textContent.trim(), path + ': clean error heading')
  assert.match(document.querySelector('meta[name="robots"]')?.getAttribute('content') || '', /noindex/)
  assert.equal(document.querySelectorAll('form').length, 0, path + ': invalid link cannot confirm an action')
  return html
}
async function boundedFetch(url, options = {}) {
  return fetch(url, {...options, redirect: 'manual', signal: AbortSignal.timeout(20000)})
}
export async function assertImageBytes(bytes) {
  const info = await sharp(bytes).metadata()
  assert.ok(info.width > 0 && info.height > 0, 'decodable image')
  await sharp(bytes).raw().toBuffer()
  return info
}
export async function imageProof(url, origin, expected = {}) {
  const target = new URL(url)
  // Deterministic fixtures must use owned media. Live CDN availability is a separate read-only gate.
  assert.equal(target.origin, origin, 'Fixture unexpectedly depends on external media: ' + target.hostname)
  const response = await boundedFetch(target)
  assert.equal(response.status, 200, 'image status ' + target.pathname)
  assert.match(response.headers.get('content-type') || '', /^image\//)
  const bytes = Buffer.from(await response.arrayBuffer())
  assert.ok(bytes.length > 100)
  const info = await assertImageBytes(bytes)
  if (expected.imageWidth) assert.equal(info.width, Number(expected.imageWidth), 'real OG image width')
  if (expected.imageHeight) assert.equal(info.height, Number(expected.imageHeight), 'real OG image height')
  if (target.pathname === '/images/systems/manual-ro-vortex-hero-v3.jpg') {
    assert.equal(createHash('sha256').update(bytes).digest('hex'), '919650216ee760c86f916f3c5004cc8e8c32d10808650d5860ed4698c2f13f78')
    assert.equal(info.width, 1024); assert.equal(info.height, 1024)
  }
  if (target.pathname.startsWith('/images/')) {
    const committed = await readFile(resolve('public', '.' + target.pathname))
    assert.deepEqual(bytes, committed, 'served local image equals committed bytes')
  }
}
async function browserNavigation(origin, fixture) {
  let modulePath = process.env.PUBLIC_SOCIAL_BROWSER_MODULE
  if (!modulePath) {
    try {await access('/srv/ops/qa/node_modules/playwright/index.mjs'); modulePath = '/srv/ops/qa/node_modules/playwright/index.mjs'} catch { /* CI supplies its isolated browser module explicitly. */ }
  }
  if (!modulePath) {
    console.log('UNVERIFIED browser navigation: set PUBLIC_SOCIAL_BROWSER_MODULE (required in CI)')
    return
  }
  const {chromium} = await import(pathToFileURL(modulePath).href)
  const browser = await chromium.launch({headless: true,
    ...(process.env.PUBLIC_SOCIAL_BROWSER_EXECUTABLE ? {executablePath: process.env.PUBLIC_SOCIAL_BROWSER_EXECUTABLE} : modulePath.startsWith('/srv/ops/qa/') ? {executablePath: '/opt/google/chrome/chrome'} : {}),
    args: ['--disable-dev-shm-usage', '--no-sandbox']})
  try {
    const context = await browser.newContext()
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    const page = await context.newPage()
    await page.goto(origin + '/', {waitUntil: 'networkidle'})
    for (const path of ['/systems', '/articles', '/']) {
      await page.locator(`a[href="${path}"]`).first().click()
      await page.waitForURL(origin + path)
      await page.waitForFunction(url => new URL(document.querySelector('meta[property="og:url"]')?.getAttribute('content') || location.origin).href === url, origin + path)
      const html = await page.content()
      assertSocial(html, fixture.urls.find(url => url.path === path) || {path}, origin, true)
      for (const secret of fixture.forbidden) assert.ok(!html.includes(secret), 'client navigation cache leak')
    }
    console.log('PASS fresh-browser cross-route social tag navigation')
  } finally {await browser.close()}
}
export async function runIntegration() {
  const root = process.env.PROOF_BASE_URL
  assert.ok(root && new URL(root).hostname === '127.0.0.1', 'owned loopback server required')
  const origin = new URL(root).origin
  const fixture = JSON.parse(await readFile(process.env.PUBLIC_SOCIAL_FIXTURES, 'utf8'))
  assertRouteCoverage(await discoverRoutes(), publicRoutePolicies, await buildRoutes(process.env.PAYLOAD_PROOF_DIST || '.next'))
  const seen = new Set(), images = new Map()
  for (const expected of fixture.urls) {
    seen.add(expected.template)
    for (const agent of ['Mozilla/5.0', 'Twitterbot/1.0']) {
      const response = await boundedFetch(root + expected.path, {headers: {'user-agent': agent}})
      const html = await response.text()
      if (expected.destination) {
        assert.equal(response.status, expected.status || 308, expected.path)
        assert.equal(new URL(response.headers.get('location'), root).href, new URL(expected.destination, root).href)
      } else {
        assert.equal(response.status, 200, expected.path)
        assert.match(response.headers.get('content-type') || '', /text\/html/)
        let tags
        try {tags = assertSocial(html, expected, origin, agent.startsWith('Twitterbot'))}
        catch (error) {throw new Error(expected.path + ' [' + agent + ']: ' + error.message, {cause: error})}
        images.set(tags['og:image'], tags)
      }
      for (const secret of fixture.forbidden) assert.ok(!html.includes(secret), expected.path + ': private fixture leaked')
    }
  }
  for (const entry of publicRoutePolicies.filter(p => p.kind === 'public')) assert.ok(seen.has(entry.template), 'Public template has no reachable fixture: ' + entry.template)
  for (const expected of fixture.denied) {
    const response = await boundedFetch(root + expected.path, {headers: {'user-agent': 'Twitterbot'}})
    const html = await response.text()
    if (expected.status) assert.equal(response.status, expected.status, expected.path)
    else assertExcludedResponse(routePolicyFor(expected.path), response.status, response.headers.get('content-type') || '')
    for (const secret of fixture.forbidden) assert.ok(!html.includes(secret), expected.path + ': private fixture leaked')
    if (response.status >= 300 && response.status < 400) {
      const target = new URL(response.headers.get('location'), origin)
      assert.equal(target.origin, origin, 'protected redirect stays on owned origin')
      assert.equal(target.pathname, '/login', 'anonymous learner redirects to login')
    }
    if (response.status === 404 && (response.headers.get('content-type') || '').includes('text/html')) {
      const window = new Window()
      const document = new window.DOMParser().parseFromString(html, 'text/html')
      const robots = [...document.querySelectorAll('meta[name="robots"]')].map(meta => meta.getAttribute('content')).join(',')
      assert.match(robots, /noindex/, expected.path + ': not-found must remain noindex')
    }
    if (response.status === 200) assert.fail('denied fixture returned anonymous 200: ' + expected.path)
  }
  for (const expected of publicRoutePolicies.filter(p => p.kind === 'redirect')) {
    const response = await boundedFetch(root + expected.template)
    assert.equal(response.status, 308, expected.template)
    assert.equal(new URL(response.headers.get('location'), root).href, new URL(expected.destination, root).href)
  }
  for (const entry of publicRoutePolicies.filter(p => p.kind === 'non-html')) {
    const path = entry.template.replace(/\[\.\.\.[^\]]+\]/g, 'fixture-missing').replace(/\[[^\]]+\]/g, 'fixture-missing')
    const response = await boundedFetch(root + path)
    assertExcludedResponse(entry, response.status, response.headers.get('content-type') || '')
    await response.arrayBuffer()
  }
  for (const entry of publicRoutePolicies.filter(p => p.kind === 'tokenized')) {
    for (const agent of ['Mozilla/5.0', 'Twitterbot/1.0']) {
      const response = await boundedFetch(root + entry.template, {headers: {'user-agent': agent}})
      const html = await assertTokenizedResponse(response, entry.template)
      for (const secret of fixture.forbidden) assert.ok(!html.includes(secret), entry.template + ': private fixture leaked')
    }
  }
  for (const [url, tags] of images) await imageProof(url, origin, tags)
  // A signed-in fixture request followed by a fresh anonymous public request must not poison metadata.
  if (fixture.learner) {
    const login = await boundedFetch(root + '/admin/api/users/login', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(fixture.learner)})
    assert.equal(login.status, 200)
    const {token} = await login.json()
    const privateResponse = await boundedFetch(root + '/account', {headers: {cookie: 'payload-token=' + token}})
    assert.equal(privateResponse.status, 200)
    await privateResponse.text()
    for(const entry of fixture.protectedLessons || []) {
      const response=await boundedFetch(root+entry.path,{headers:{cookie:'payload-token='+token}})
      assert.equal(response.status,entry.status,entry.path+': authenticated lesson lifecycle')
      let protectedHTML=await response.text()
      if(entry.destination) {
        assert.equal(new URL(response.headers.get('location'),root).href,new URL(entry.destination,root).href,'protected video alias')
        const destination=await boundedFetch(root+entry.destination,{headers:{cookie:'payload-token='+token}})
        assert.equal(destination.status,200,'authenticated canonical video lesson')
        protectedHTML=await destination.text()
      }
      if(entry.status===200 || entry.destination) {
        const tags=parseSocial(protectedHTML)
        for(const secret of fixture.forbidden)for(const value of Object.values(tags))assert.ok(!String(value).includes(secret),'private metadata leak')
      } else for(const secret of entry.forbidden || [])assert.ok(!protectedHTML.includes(secret),entry.path+': unreleased lesson leak')
    }
    const publicResponse = await boundedFetch(root + '/')
    const html = await publicResponse.text()
    assertSocial(html, {path: '/'}, origin)
    for (const secret of fixture.forbidden) assert.ok(!html.includes(secret), 'request cache leak')
  }
  await browserNavigation(origin, fixture)
  console.log(`PASS production public social metadata: ${fixture.urls.length} URLs, two user agents, ${images.size} decoded images, all policies and build manifests`)
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await runIntegration()
