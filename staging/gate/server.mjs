import {isAuthenticatedWorkerResponse, workerCacheControl} from '../../pwa/worker-headers.ts'
import 'next/dist/server/node-environment.js'
import http from 'node:http'
import {Readable} from 'node:stream'
import next from 'next'
import {NextRequest} from 'next/server.js'
import {gateOrigin, gateHost} from './config.ts'
import {gateResponseHeaders, gateVary} from './response.ts'
import {withStagingGate} from './handler.ts'
import {ambiguousRawPath} from './security.ts'

// Next normalizes paths before proxy.ts and its static handler may replace cache
// policy afterwards. This preview-only server owns the final HTTP boundary.
// Preserve all unrelated headers, multiple Set-Cookie values and RSC Vary values.
export function decorateServerResponse(response, context) {
  const original = response.writeHead
  response.writeHead = function (status, reason, headers) {
    if (typeof reason !== 'string') { headers = reason; reason = undefined }
    const pairs = Array.isArray(headers)
      ? Array.from({length: headers.length / 2}, (_, i) => [headers[i * 2], headers[i * 2 + 1]])
      : Object.entries(headers || {})
    const varies = [String(this.getHeader('vary') || '')]
    const filtered = []
    for (const [name, value] of pairs) {
      const lower = name.toLowerCase()
      if (lower === 'vary') varies.push(String(value))
      else if (!(lower in gateResponseHeaders)) filtered.push(name, value)
    }
    for (const [name, value] of Object.entries(gateResponseHeaders)) this.setHeader(name, value)
    const contentType = pairs.find(([name]) => name.toLowerCase() === 'content-type')?.[1] || this.getHeader('content-type') || ''
    if (isAuthenticatedWorkerResponse(context, status, String(contentType))) this.setHeader('Cache-Control', workerCacheControl)
    this.setHeader('Vary', gateVary(...varies))
    return reason === undefined ? original.call(this, status, filtered) : original.call(this, status, reason, filtered)
  }
}

async function send(response, outgoing, method) {
  outgoing.statusCode = response.status
  for (const [key, value] of response.headers) if (key !== 'set-cookie') outgoing.setHeader(key, value)
  const cookies = response.headers.getSetCookie()
  if (cookies.length) outgoing.setHeader('Set-Cookie', cookies)
  if (!response.body || method === 'HEAD') { outgoing.end(); return }
  for await (const chunk of response.body) {
    if (!outgoing.write(chunk)) await new Promise(resolve => outgoing.once('drain', resolve))
  }
  outgoing.end()
}

export async function startGatedServer(args) {
  const option = (names, fallback) => {
    const index = args.findIndex(value => names.includes(value))
    return index >= 0 ? args[index + 1] : fallback
  }
  const hostname = option(['--hostname', '-H'], '0.0.0.0')
  const port = Number(option(['--port', '-p'], process.env.PORT || '3000'))
  const app = next({dev: false, hostname, port})
  await app.prepare()
  const application = app.getRequestHandler()
  const server = http.createServer(async (incoming, outgoing) => {
    const context = {pathname: (incoming.url || '/').split('?')[0], authenticated: false}
    decorateServerResponse(outgoing, context)
    try {
      const rawPath = (incoming.url || '/').split('?')[0]
      const healthRead = rawPath === '/healthz' && ['GET', 'HEAD'].includes(incoming.method)
      if (!healthRead && ![gateHost, gateHost + ':443'].includes(incoming.headers.host)) { outgoing.statusCode = 421; outgoing.end(); return }
      // Reject ambiguity before URL and framework normalization. Alternate health
      // spellings never gain the exact health exemption.
      if (ambiguousRawPath(rawPath)) {
        outgoing.statusCode = 401; outgoing.end(); return
      }
      const options = {method: incoming.method, headers: incoming.headers}
      if (rawPath === '/_staging-gate/login' && incoming.method === 'POST') {
        options.body = Readable.toWeb(incoming); options.duplex = 'half'
      }
      const request = new NextRequest(gateOrigin + (incoming.url || '/'), options)
      const response = await withStagingGate(request, async () => new Response(null, {headers: {'x-staging-gate-forward': '1'}}), undefined, rawPath)
      if (response.headers.get('x-staging-gate-forward') === '1') {
        context.authenticated = true
        await application(incoming, outgoing)
      }
      else await send(response, outgoing, incoming.method)
    } catch {
      // Never log bodies, cookie values, credentials or arbitrary errors.
      if (!outgoing.headersSent) { outgoing.statusCode = 503; outgoing.end() }
      else outgoing.destroy()
    }
  })
  server.on('clientError', (_error, socket) => {
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nX-Robots-Tag: noindex, nofollow\r\nCache-Control: private, no-store, max-age=0\r\nCDN-Cache-Control: no-store\r\nSurrogate-Control: no-store\r\nVary: Cookie\r\nContent-Length: 0\r\n\r\n')
  })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, hostname, resolve) })
  console.log('Staging preview server ready')
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
    server.close(() => app.close().finally(() => process.exit(0)))
    server.closeAllConnections()
  })
  return server
}
