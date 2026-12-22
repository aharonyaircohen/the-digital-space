import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

test('conversion SQL loader works when the bundler supplies a non-native URL constructor', async () => {
  const NativeURL = globalThis.URL
  const expected = await readFile(new NativeURL('../conversion/schema.sql', import.meta.url), 'utf8')
  // Next's asset rewriting can produce URL-like objects rejected by node:fs.
  globalThis.URL = class AssetURL {
    constructor(value, base) { this.href = new NativeURL(value, base).href }
  }
  try {
    const {readConversionSQL} = await import('../conversion/sql-source.mjs')
    assert.equal(await readConversionSQL(), expected)
  } finally {
    globalThis.URL = NativeURL
  }
})
