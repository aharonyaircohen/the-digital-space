// Minimal private S3 HTTP fixture for the real AWS SDK and Payload adapter.
import { createServer } from 'node:http'
import { once } from 'node:events'

export async function startS3Fixture(port = 0) {
  const objects = new Map()
  const uploads = new Map()
  const calls = []
  async function read(request) {
    const chunks = []
    for await (const chunk of request) chunks.push(chunk)
    return Buffer.concat(chunks)
  }
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1')
    const key = decodeURIComponent(url.pathname)
    const query = url.searchParams
    const error = (status, code) => {
      response.writeHead(status, { 'Content-Type': 'application/xml' })
      response.end(`<Error><Code>${code}</Code><Message>${code}</Message></Error>`)
    }
    if (!request.headers.authorization?.startsWith('AWS4-HMAC-SHA256 Credential=fixture-key/')) {
      error(403, 'AccessDenied')
      return
    }

    calls.push({method:request.method, key, query})
    const metadata = Object.fromEntries(Object.entries(request.headers).filter(([name]) => name.startsWith('x-amz-meta-')))
    const sendXml = body => response.writeHead(200, {'Content-Type':'application/xml'}).end(body)
    if (request.method === 'GET' && query.get('list-type') === '2') {
      const bucket = key.replace(/\/$/, '') + '/'
      const prefix = bucket + (query.get('prefix') ?? '')
      const matching = [...objects].filter(([name]) => name.startsWith(prefix)).sort(([a],[b]) => a.localeCompare(b))
      const start = Number(query.get('continuation-token') ?? 0)
      const page = matching.slice(start, start + 3)
      const more = start + page.length < matching.length
      sendXml('<ListBucketResult>' + page.map(([name, object]) =>
        '<Contents><Key>' + name.slice(bucket.length).replaceAll('&','&amp;').replaceAll('<','&lt;') + '</Key><LastModified>' +
        object.modified.toISOString() + '</LastModified></Contents>').join('') +
        '<IsTruncated>' + more + '</IsTruncated>' +
        (more ? '<NextContinuationToken>' + (start + page.length) + '</NextContinuationToken>' : '') + '</ListBucketResult>')
      return
    }
    if (request.method === 'POST' && query.has('uploads')) {
      uploads.set(key, {chunks:new Map(), metadata})
      sendXml('<InitiateMultipartUploadResult><UploadId>fixture-upload</UploadId></InitiateMultipartUploadResult>')
      return
    }
    if (query.has('uploadId') && uploads.has(key)) {
      const upload = uploads.get(key)
      if (request.method === 'PUT') {
        upload.chunks.set(Number(query.get('partNumber')), await read(request))
        response.writeHead(200, {ETag:'"part"'}).end()
      } else if (request.method === 'POST') {
        await read(request)
        const body = Buffer.concat([...upload.chunks].sort(([a],[b]) => a-b).map(([,chunk]) => chunk))
        objects.set(key, {body, type:'application/octet-stream', modified:new Date(), metadata:upload.metadata})
        uploads.delete(key)
        sendXml('<CompleteMultipartUploadResult><ETag>"fixture"</ETag></CompleteMultipartUploadResult>')
      } else {
        uploads.delete(key)
        response.writeHead(204).end()
      }
      return
    }

    if (request.method === 'PUT') {
      const body = await read(request)
      if (request.headers['if-none-match'] === '*' && objects.has(key)) {
        error(412, 'PreconditionFailed')
        return
      }
      objects.set(key, {body, type:request.headers['content-type'], modified:new Date(), metadata})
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
      ...object.metadata,
      'Content-Length': body.length,
      ETag: '"fixture"',
      ...(range ? { 'Content-Range': `bytes ${range[1]}-${range[2]}/${object.body.length}` } : {}),
    })
    response.end(request.method === 'HEAD' ? undefined : body)
  })
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  return {server, objects, calls, endpoint: `http://127.0.0.1:${server.address().port}` }
}

if (import.meta.main) {
  const { endpoint } = await startS3Fixture(Number(process.argv[2]))
  console.log(endpoint)
}
