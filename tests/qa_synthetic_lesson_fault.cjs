// Test-only, one-shot local query failure. No inspection of query parameters or data.
const {Client} = require('pg')
const {existsSync, unlinkSync} = require('node:fs')
const {basename, dirname} = require('node:path')
const marker = process.env.PROOF_LESSON_FAIL_ONCE
if (marker) {
  if (!basename(dirname(marker)).startsWith('tds-b3d-fault-') ||
      process.env.PROOF_BASE_URL?.startsWith('http://127.0.0.1:') !== true ||
      !/^postgres:\/\/[^@]+@127\.0\.0\.1:[0-9]+\//.test(process.env.DATABASE_URL || '')) {
    throw new Error('Synthetic fault fixture requires isolated loopback configuration')
  }
  const query = Client.prototype.query
  Client.prototype.query = function (...args) {
    const statement = typeof args[0] === 'string' ? args[0] : args[0]?.text
    if (typeof statement === 'string' && /^\s*select\b/i.test(statement) &&
        /\bfrom\s+(?:"[^"]+"\.)?"lessons"(?:\s|$)/i.test(statement) && existsSync(marker)) {
      try { unlinkSync(marker) } catch(error) {
        if (error.code === 'ENOENT') return query.apply(this, args)
        throw error
      }
      const fault = new Error('SYNTHETIC_LESSON_READ_FAILURE')
      const callback = [args[2], args[1], args[0]?.callback].find(arg => typeof arg === 'function')
      if (callback) {
        queueMicrotask(() => callback(fault))
        return undefined
      }
      return Promise.reject(fault)
    }
    return query.apply(this, args)
  }
}
