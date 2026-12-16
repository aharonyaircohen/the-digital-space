'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const http = require('node:http')
const {chromium} = require('playwright')
const {chromiumLaunchOptions} = require('./browser-launch.cjs')
const {activateLink} = require('./site-shell.cjs')

test('every source occurrence must activate even when another page shares its destination', async () => {
  const server = http.createServer((request, response) => {
    response.setHeader('content-type', 'text/html')
    response.end('<header data-site-header>fixture</header>' + (request.url === '/target' ? 'target' : `<a href="/target" ${request.url === '/blocked' ? 'onclick="event.preventDefault()"' : ''}>open</a>`))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${server.address().port}`
  const browser = await chromium.launch(chromiumLaunchOptions())
  try {
    const context = await browser.newContext()
    const page = await context.newPage()
    const target = new URL('/target', origin)
    for (const route of ['/first', '/second']) {
      await page.goto(origin + route)
      await activateLink(page, page.locator('a'), target, 3000)
      assert.equal(page.url(), origin + route, 'source is preserved for next occurrence')
    }
    const secondContext = await browser.newContext()
    const secondPage = await secondContext.newPage()
    await secondPage.goto(origin + '/parallel')
    await Promise.all([activateLink(page, page.locator('a'), target, 3000), activateLink(secondPage, secondPage.locator('a'), target, 3000)])
    await secondContext.close()
    await page.goto(origin + '/blocked')
    await assert.rejects(activateLink(page, page.locator('a'), target, 500), /Timeout/)
    await page.goto(origin + '/overlay')
    await page.evaluate(() => {const overlay = document.createElement('div'); overlay.style = 'position:fixed;inset:0;z-index:100'; document.body.append(overlay)})
    await assert.rejects(activateLink(page, page.locator('a'), target, 500), /Timeout/)
  } finally {await browser.close(); await new Promise(resolve => server.close(resolve))}
})
