import assert from 'node:assert/strict'
import test from 'node:test'
import {unstable_getResponseFromNextConfig} from 'next/experimental/testing/server.js'
import nextConfig from '../next.config.mjs'

const origin = 'https://example.invalid'
const source = '/courses/chronic-dehydration-1'
const destination = '/courses/chronic-dehydration/enroll'
const route = path => unstable_getResponseFromNextConfig({url: origin + path, nextConfig})

test('chronic dehydration course redirects permanently to enrollment, preserving query', async () => {
  for (const legacy of [source, source + '/enroll', source + '/enroll/submit']) for (const query of ['', '?ref=old&next=%2Flearn']) {
    const target = destination + (legacy.endsWith('/submit') ? '/submit' : '')
    const response = await route(legacy + query)
    assert.equal(response.status, 308)
    assert.equal(response.headers.get('location'), origin + target + query)
    const enrollment = await route(new URL(response.headers.get('location')).pathname + query)
    assert.equal(enrollment.status, 200)
    assert.equal(enrollment.headers.get('location'), null)
  }
})

test('enrollment and unrelated course paths are not redirected', async () => {
  for (const path of [destination, destination + '?ref=direct', source + '-other', source + '/lesson', '/courses/masa-banishima']) {
    const response = await route(path)
    assert.equal(response.status, 200, path)
    assert.equal(response.headers.get('location'), null, path)
  }
})

test('legacy submit redirect preserves a real POST body and query in one hop', async () => {
  const {createServer} = await import('node:http')
  const {once} = await import('node:events')
  const requests = []
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    requests.push({url:req.url, method:req.method, body:Buffer.concat(chunks).toString()})
    const response = await route(req.url)
    res.statusCode = response.status
    const location = response.headers.get('location')
    if (location) res.setHeader('location', new URL(location).pathname + new URL(location).search)
    res.end('ok')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const url = `http://127.0.0.1:${server.address().port}`
    const response = await fetch(url + source + '/enroll/submit?ref=legacy', {
      method:'POST', headers:{'content-type':'application/x-www-form-urlencoded'}, body:'intent=free&next=%2Flearn%2F4',
    })
    assert.equal(response.status, 200)
    assert.deepEqual(requests.map(r => r.url), [source + '/enroll/submit?ref=legacy', destination + '/submit?ref=legacy'])
    assert.ok(requests.every(r => r.method === 'POST' && r.body === 'intent=free&next=%2Flearn%2F4'))
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
})
