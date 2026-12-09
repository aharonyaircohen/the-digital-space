import assert from 'node:assert/strict'
import test from 'node:test'
import {createRequire} from 'node:module'
const require = createRequire(import.meta.url)
const {runPreviewDrafts} = require(process.env.PREVIEW_DRAFTS_MODULE || '../ops/qa/preview-drafts.cjs')

test('authenticated discovery sends the exact browser origin and disables redirects', async () => {
  const requests = []
  const page = {
    goto: async () => {}, fill: async () => {}, click: async () => {}, waitForURL: async () => {},
    request: {get: async (url, options) => {
      requests.push({url, options})
      return {ok: () => false, status: () => 403}
    }},
  }
  await runPreviewDrafts({
    browser: {newContext: async () => ({newPage: async () => page, close: async () => {}})},
    baseUrl: 'https://staging.example.invalid/path', email: 'fixture', password: 'fixture',
    installNetworkGuard: async () => {}, record: () => {}, note: () => {},
  })
  assert.equal(requests.length, 1)
  assert.equal(requests[0].options?.headers?.Origin, 'https://staging.example.invalid')
  assert.equal(requests[0].options?.maxRedirects, 0)
})
