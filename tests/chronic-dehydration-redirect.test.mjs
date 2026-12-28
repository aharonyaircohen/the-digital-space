import assert from 'node:assert/strict'
import test from 'node:test'
import {unstable_getResponseFromNextConfig} from 'next/experimental/testing/server.js'
import nextConfig from '../next.config.mjs'

const origin = 'https://example.invalid'
const source = '/courses/chronic-dehydration-1'
const destination = source + '/enroll'
const route = path => unstable_getResponseFromNextConfig({url: origin + path, nextConfig})

test('chronic dehydration course redirects permanently to enrollment, preserving query', async () => {
  for (const query of ['', '?ref=old&next=%2Flearn']) {
    const response = await route(source + query)
    assert.equal(response.status, 308)
    assert.equal(response.headers.get('location'), origin + destination + query)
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
