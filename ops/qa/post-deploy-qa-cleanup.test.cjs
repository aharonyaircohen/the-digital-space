// Offline proof: execute the runner's actual cleanup block with synthetic pages.
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { test } = require('node:test')
const vm = require('node:vm')

const source = readFileSync(join(__dirname, 'post-deploy-qa.cjs'), 'utf8')
const start = source.indexOf('      if (savedChanged && !finalVerificationOk) {')
const end = source.indexOf('\n      // Cleanup\n', start)
assert.ok(start >= 0 && end > start, 'cleanup extraction boundaries')
const cleanup = source.slice(start, end)

async function runCleanup(status, json, observedStart) {
  const allowedProgressPositionPages = new Set()
  const listeners = new Map()
  const timers = new Set()
  let navigations = 0
  let reads = 0
  let jsonCalls = 0
  const request = {
    method: () => 'POST',
    url: () => 'https://qa.invalid/api/progress-position',
    postDataJSON: () => ({ positionSeconds: 12 }),
  }
  const response = {
    request: () => request,
    status: () => status,
    json: () => { jsonCalls++; return json() },
  }
  const page = {
    isClosed: () => false,
    on: (event, handler) => listeners.set(event, handler),
    goto: async () => {
      assert.equal(allowedProgressPositionPages.has(page), false, 'navigation writes disabled')
      navigations++
    },
    waitForLoadState: async () => {},
    waitForTimeout: async () => {},
    getByRole: () => ({ isVisible: async () => true, click: async () => {} }),
    locator: () => ({ waitFor: async () => {} }),
    evaluate: async () => {
      assert.equal(allowedProgressPositionPages.has(page), true, 'restore write enabled')
      listeners.get('request')(request)
      listeners.get('response')(response)
    },
  }
  const sandbox = {
    savedChanged: true,
    finalVerificationOk: false,
    mockPage: page,
    mockScope: 'synthetic',
    S0: 12,
    origin: 'https://qa.invalid',
    lessonUrl: 'https://qa.invalid/learn/synthetic?lesson=1',
    caseResult: { ok: false, detail: 'original case failed' },
    allowedProgressPositionPages,
    URL,
    setTimeout: (fn, ms) => {
      assert.equal(ms, 3000, 'documented JSON timeout budget')
      const timer = setTimeout(fn, ms)
      timers.add(timer)
      return timer
    },
    clearTimeout: (timer) => { clearTimeout(timer); timers.delete(timer) },
    withWrites: async (p, fn) => {
      allowedProgressPositionPages.add(p)
      try { await fn() } finally { allowedProgressPositionPages.delete(p) }
    },
    parseStartFromIframe: async () => {
      assert.equal(navigations, 2, 'fresh load precedes start read')
      assert.equal(allowedProgressPositionPages.has(page), false, 'verification writes disabled')
      reads++
      return observedStart
    },
  }
  const before = Date.now()
  const result = await vm.runInNewContext(`(async () => { ${cleanup}; return caseResult })()`, sandbox)
  assert.equal(navigations, 2)
  assert.equal(reads, 1)
  assert.equal(jsonCalls, 1)
  assert.equal(timers.size, 0, 'JSON timer cleared')
  assert.equal(allowedProgressPositionPages.size, 0)
  return { result, elapsed: Date.now() - before }
}

for (const observedStart of [12, 29]) {
  test(`403 reports persisted start=${observedStart} and fails`, async () => {
    const { result } = await runCleanup(403, async () => ({}), observedStart)
    assert.equal(result.ok, false)
    assert.match(result.detail, /^RESTORE FAILED: Restore POST status=403 json=ok;/)
    assert.ok(result.detail.includes(`fresh-load start=${observedStart} expected=12`))
  })
}

test('JSON parse rejection still verifies and reports', async () => {
  const { result } = await runCleanup(200, async () => { throw new Error('synthetic body') }, 29)
  assert.equal(result.ok, false)
  assert.match(result.detail, /RESTORE FAILED: Restore POST status=200 json=failed; fresh-load start=29 expected=12/)
  assert.ok(!result.detail.includes('synthetic body'))
})

test('stalled JSON times out, verifies, reports, and clears its timer', { timeout: 6000 }, async () => {
  const { result, elapsed } = await runCleanup(200, () => new Promise(() => {}), 29)
  assert.ok(elapsed >= 2900 && elapsed < 5500, `bounded completion: ${elapsed} ms`)
  assert.equal(result.ok, false)
  assert.match(result.detail, /RESTORE FAILED: Restore POST status=200 json=timeout; fresh-load start=29 expected=12/)
})

test('verified cleanup preserves the original case failure', async () => {
  const { result } = await runCleanup(200, async () => ({}), 12)
  assert.equal(result.ok, false)
  assert.equal(result.detail, 'original case failed')
})
