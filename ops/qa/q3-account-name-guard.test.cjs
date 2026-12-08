// Real-browser regression for Q3's redirect guard. Disposable loopback only;
// no application, login, credentials, or remote requests. Default QA is unchanged.
'use strict'

const assert = require('node:assert/strict')
const http = require('node:http')
const test = require('node:test')
const { installGuard } = require('./q3-account-name.cjs')

process.env.PLAYWRIGHT_BROWSERS_PATH ||= '/srv/ops/qa/browsers'
let chromium
try { ({ chromium } = require('playwright')) } catch {
  ({ chromium } = require('/srv/ops/qa/node_modules/playwright'))
}

const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const close = server => new Promise(resolve => server.close(resolve))

test('browser GET and name POST redirects never reach forbidden paths or origins', async () => {
  let destinationHits = 0
  let forbiddenHits = 0
  let namePosts = 0
  let status = 302
  let location = ''
  const destination = http.createServer((_req, res) => {
    destinationHits += 1
    res.end('unexpected destination')
  })
  const source = http.createServer((req, res) => {
    if (req.url === '/forbidden') {
      forbiddenHits += 1
      res.end('unexpected path')
    } else if (req.url === '/jump' || req.url === '/account/name') {
      if (req.method === 'POST') namePosts += 1
      res.writeHead(status, { Location: location })
      res.end()
    } else {
      res.setHeader('Content-Type', 'text/html')
      res.end(`<button id="save">Synthetic save</button><script>
        document.querySelector('#save').addEventListener('click', () => {
          fetch('/account/name', {method:'POST', headers:{'Content-Type':'application/json'},
            body:JSON.stringify({name:'QA'})}).then(() => window.done=true, () => window.done=true)
        })
      </script>`)
    }
  })
  let browser
  try {
    await listen(destination)
    await listen(source)
    const origin = `http://127.0.0.1:${source.address().port}`
    const foreign = `http://127.0.0.1:${destination.address().port}`
    browser = await chromium.launch({ headless: true })
    for (const code of [302, 307]) {
      for (const target of ['foreign-origin', 'forbidden-path']) {
        status = code
        location = target === 'foreign-origin' ? `${foreign}/destination` : `${origin}/forbidden`
        for (const method of ['GET', 'POST']) {
          const ctx = await browser.newContext({ serviceWorkers: 'block' })
          try {
            await installGuard(ctx, origin)
            const page = await ctx.newPage()
            if (method === 'GET') {
              await assert.rejects(page.goto(`${origin}/jump`), /ERR_FAILED|ERR_ABORTED/)
            } else {
              await page.goto(`${origin}/fixture`)
              const priorPosts = namePosts
              await page.locator('#save').click()
              await page.waitForFunction(() => window.done === true)
              assert.equal(namePosts, priorPosts + 1, 'the UI POST must reach the redirecting source')
            }
            assert.equal(destinationHits, 0, `${code} ${target} ${method}: foreign origin untouched`)
            assert.equal(forbiddenHits, 0, `${code} ${target} ${method}: forbidden path untouched`)
          } finally {
            await ctx.close()
          }
        }
      }
    }
    assert.equal(namePosts, 4)
  } finally {
    if (browser) await browser.close()
    await Promise.all([close(source), close(destination)])
  }
})
