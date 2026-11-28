// Minimal private S3 HTTP fixture for the real AWS SDK and Payload adapter.
import { createServer } from 'node:http'
import { once } from 'node:events'

export async function startS3Fixture(port = 0) {
  const objects = new Map()
  const server = createServer(async (request, response) => {
    const key = decodeURIComponent(new URL(request.url, 'http://127.0.0.1').pathname)
    const error = (status, code) => {
      response.writeHead(status, { 'Content-Type': 'application/xml' })
      response.end(`<Error><Code>${code}</Code><Message>${code}</Message></Error>`)
    }
    if (!request.headers.authorization?.startsWith('AWS4-HMAC-SHA256 Credential=fixture-key/')) {
      error(403, 'AccessDenied')
      return
    }

    if (request.method === 'PUT') {
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      if (request.headers['if-none-match'] === '*' && objects.has(key)) {
        error(412, 'PreconditionFailed')
        return
      }
      objects.set(key, { body: Buffer.concat(chunks), type: request.headers['content-type'] })
      response.writeHead(200, { ETag: '"fixture"' }).end()
      return
    }
    if (request.method === 'DELETE') {
      objects.delete(key)
      response.writeHead(204).end()
      return
    }
    if (request.method === 'HEAD' && /^\/[^/]+\/?$/.test(key)) {
      response.writeHead(200).end()
      return
    }
    const object = objects.get(key)
    if (!object) {
      error(404, 'NoSuchKey')
      return
    }
    const range = request.headers.range?.match(/^bytes=(\d+)-(\d+)$/)
    const body = range ? object.body.subarray(Number(range[1]), Number(range[2]) + 1) : object.body
    response.writeHead(range ? 206 : 200, {
      'Content-Type': object.type,
      'Content-Length': body.length,
      ETag: '"fixture"',
      ...(range ? { 'Content-Range': `bytes ${range[1]}-${range[2]}/${object.body.length}` } : {}),
    })
    response.end(request.method === 'HEAD' ? undefined : body)
  })
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  return { server, endpoint: `http://127.0.0.1:${server.address().port}` }
}

if (import.meta.main) {
  const { endpoint } = await startS3Fixture(Number(process.argv[2]))
  console.log(endpoint)
}
