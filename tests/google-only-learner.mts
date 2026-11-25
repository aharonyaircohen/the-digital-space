// Production learner page SSR + real Chromium on loopback; Google script and attempt API are mocked.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { renderToString } from 'react-dom/server'
import LoginPage from '../app/(learner)/login/page'
const next = '/learn/42'
const render = async () => renderToString(await LoginPage({searchParams: Promise.resolve({next})}))
process.env.GOOGLE_LEARNER_PILOT = '0'
assert.match(await render(), /type="password"/)
Object.assign(process.env, {
  GOOGLE_LEARNER_PILOT:'1', RENDER:'true', PAYLOAD_RENDER_STAGING:'1',
  RENDER_EXTERNAL_HOSTNAME:'tdspace.onrender.com', RENDER_SERVICE_ID:'srv-dc3itaq9lscs73b26tl0',
  GOOGLE_CLIENT_ID:'1234-synthetic.apps.googleusercontent.com', GOOGLE_PILOT_TESTERS:'mock@example.invalid',
  GOOGLE_PILOT_SESSION_GENERATION:'synthetic-generation',
})
const enabled = await render()
assert.doesNotMatch(enabled, /type="password"|כניסת הדמו הקיימת/)
assert.match(enabled, /טוען כניסה עם Google/)
process.env.RENDER_EXTERNAL_HOSTNAME = 'other.invalid'
assert.match(await render(), /type="password"/)

const bundle = (await build({
  stdin: {contents: `
    import {createElement} from 'react'
    import {createRoot} from 'react-dom/client'
    import {GoogleButton} from './app/(learner)/_components/google-button'
    createRoot(document.getElementById('root')).render(createElement(GoogleButton, {
      clientID: '1234-synthetic.apps.googleusercontent.com', next: '/learn/42', learnerLoadingGuard: true,
      loginURI: location.origin + '/auth/google/callback',
    }))
  `,resolveDir:process.cwd(),loader:'tsx'},
  jsx:'automatic',bundle:true,write:false,platform:'browser',define:{'process.env.NODE_ENV':'"production"'},
})).outputFiles[0].text

const server = createServer(async (request,response) => {
  const path=new URL(request.url || '/','http://127.0.0.1').pathname
  if (path==='/login') return response.writeHead(200,{'Content-Type':'text/html'}).end('<!doctype html><html lang="he" dir="rtl"><meta charset="utf-8"><div id="root"></div><script defer src="/browser.js"></script>')
  if (path==='/browser.js') return response.writeHead(200,{'Content-Type':'application/javascript'}).end(bundle)
  if (path==='/auth/google/attempt' && request.method==='POST') {
    const chunks=[]
    for await (const chunk of request) chunks.push(chunk)
    if (JSON.parse(Buffer.concat(chunks).toString()).next!==next) return response.writeHead(400).end()
    return response.writeHead(200,{'Content-Type':'application/json'}).end('{"nonce":"synthetic-nonce"}')
  }
  response.writeHead(404).end()
})
server.listen(0,'127.0.0.1')
try {
  await once(server,'listening')
  const address=server.address()
  if (!address || typeof address==='string') throw Error('No loopback listener')
  const browser=spawn(process.env.PYTHON || 'python3',[fileURLToPath(new URL('./google_only_learner_browser.py',import.meta.url)),String(address.port)],{stdio:'inherit'})
  const watchdog=setTimeout(()=>browser.kill('SIGKILL'),65_000)
  try {const [code]=await once(browser,'exit');assert.equal(code,0)} finally {clearTimeout(watchdog)}
} finally {server.closeAllConnections();server.close()}
