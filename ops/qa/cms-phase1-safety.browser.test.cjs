'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const {once} = require('node:events')
const {chromium} = require('playwright')
const {guardedRoute} = require('./cms-phase1-staging.cjs')
const {chromiumLaunchOptions} = require('./browser-launch.cjs')
test('lifecycle browser QA never follows external or protected redirect destinations', async () => {
  let protectedRequests = 0, externalRequests = 0, webSocketRequests = 0
  const external = http.createServer((req, res) => {externalRequests++; res.end('forbidden')})
  external.on('upgrade', (req, socket) => {webSocketRequests++; socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')})
  external.listen(0, '127.0.0.1'); await once(external, 'listening')
  const server = http.createServer((req, res) => {
    if (req.url === '/external') {res.writeHead(302, {location: `http://127.0.0.1:${external.address().port}/forbidden`}); return res.end()}
    if (req.url === '/protected') {res.writeHead(302, {location: '/learn/17530'}); return res.end()}
    if (req.url === '/identity') {res.writeHead(302, {location: '/admin/api/users/4'}); return res.end()}
    if (req.url.includes('17530') || req.url.includes('users/4')) protectedRequests++
    res.end('<html dir="rtl"><body>fixture</body></html>')
  })
  server.listen(0, '127.0.0.1'); await once(server, 'listening')
  const origin = `http://127.0.0.1:${server.address().port}`
  let browser
  try {
    browser = await chromium.launch(chromiumLaunchOptions())
    const context = await browser.newContext({serviceWorkers: 'block', permissions: ['local-network-access']})
    await context.routeWebSocket('**/*', socket => socket.close())
    await context.route('**/*', route => guardedRoute(route, origin))
    const page = await context.newPage()
    assert.equal((await page.goto(origin + '/safe')).status(), 200)
    for (const pathname of ['/external', '/protected', '/identity']) {
      const redirected = await context.newPage()
      try {await assert.rejects(() => redirected.goto(origin + pathname, {timeout: 10000}))} finally {await redirected.close()}
    }
    await page.goto(origin + '/safe')
    await page.evaluate(port => new Promise(resolve => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}/forbidden`)
      socket.onclose = resolve; socket.onerror = resolve
      setTimeout(resolve, 1000)
    }), external.address().port)
    assert.equal(webSocketRequests, 0)
    assert.equal(protectedRequests, 0)
    assert.equal(externalRequests, 0)
  } finally {
    await browser?.close()
    await Promise.all([new Promise(resolve => server.close(resolve)), new Promise(resolve => external.close(resolve))])
  }
})
