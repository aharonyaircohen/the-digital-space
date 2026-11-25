// Runs the real LoginForm with delayed React hydration and an entirely mocked auth API.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { setTimeout } from 'node:timers/promises'
import { build } from 'esbuild'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { LoginForm } from '../app/(learner)/_components/session-actions'

const cases = ['standard', 'high-dpr', 'no-js']
const gates = new Map(cases.map(name => [name, Promise.withResolvers<void>()]))
const destination = '/learn/42'
const browserBundle = (await build({
  stdin: {contents: `
    import { createElement } from 'react'
    import { hydrateRoot } from 'react-dom/client'
    import { LoginForm } from './app/(learner)/_components/session-actions'
    hydrateRoot(document.getElementById('root'), createElement(LoginForm, {destination: '/learn/42'}))
  `, resolveDir: process.cwd(), loader: 'tsx'},
  jsx: 'automatic', bundle: true, write: false, platform: 'browser',
  define: {'process.env.NODE_ENV': '"production"'},
})).outputFiles[0].text
const markup = renderToString(createElement(LoginForm, {destination}))
let loginRequests = 0
const server = createServer(async (request, response) => {
  const url = new URL(request.url || '/', 'http://127.0.0.1')
  if (request.method === 'GET' && url.pathname === '/login') {
    const scenario = url.searchParams.get('case') || ''
    if (!gates.has(scenario)) { response.writeHead(404).end(); return }
    const html = `<!doctype html><html lang="he" dir="rtl"><meta charset="utf-8">
      <div id="root">${markup}</div><script defer src="/hydrate.js?case=${scenario}"></script></html>`
    response.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store'}).end(html)
    return
  }
  const gate = gates.get(url.searchParams.get('case') || '')
  if (request.method === 'GET' && url.pathname === '/hydrate.js' && gate) {
    // Both the fixed delay and the test barrier must pass, even on slow machines.
    await Promise.all([setTimeout(3500), gate.promise])
    if (!response.destroyed) response.writeHead(200, {'Content-Type': 'application/javascript', 'Cache-Control': 'no-store'}).end(browserBundle)
    return
  }
  if (request.method === 'POST' && url.pathname === '/__test/release-hydration' && gate) {
    gate.resolve()
    response.writeHead(204).end()
    return
  }
  if (request.method === 'POST' && url.pathname === '/api/users/login') {
    loginRequests++
    try {
      assert.match(request.headers['content-type'] || '', /^application\/json\b/)
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      assert.deepEqual(JSON.parse(Buffer.concat(chunks).toString()), {
        email: 'synthetic-browser@example.invalid', password: 'not-a-real-password',
      })
      response.writeHead(200, {'Content-Type': 'application/json'}).end('{}')
    } catch { response.writeHead(400).end() }
    return
  }
  if (request.method === 'GET' && url.pathname === destination) {
    response.writeHead(200, {'Content-Type': 'text/html'}).end('<h1>Mock learning destination</h1>')
    return
  }
  response.writeHead(404).end()
})

server.listen(0, '127.0.0.1')
try {
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Loopback server unavailable')
  const browser = spawn(process.env.PYTHON || 'python3', [
    fileURLToPath(new URL('./login_hydration_browser.py', import.meta.url)), String(address.port),
  ], {stdio: 'inherit', env: process.env})
  const watchdog = globalThis.setTimeout(() => browser.kill('SIGKILL'), 90_000)
  try {
    const [status] = await once(browser, 'exit')
    assert.equal(status, 0, 'Chromium hydration regression failed')
    assert.equal(loginRequests, 2, 'One JSON login per hydrated scenario, none without JS')
  } finally { globalThis.clearTimeout(watchdog) }
} finally {
  for (const gate of gates.values()) gate.resolve()
  server.closeAllConnections()
  await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()))
}
