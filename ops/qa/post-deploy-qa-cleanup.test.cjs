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
const helperStart = source.indexOf('    async function withWrites(')
const helperEnd = source.indexOf('    // Helper to parse start=', helperStart)
assert.ok(helperStart >= 0 && helperEnd > helperStart, 'live restore helper boundaries')
const helpers = source.slice(helperStart, helperEnd)

async function runCleanup(status, json, observedStart, options = {}) {
  const allowedProgressPositionPages = new Set()
  const listeners = new Map()
  const timers = new Set()
  let navigations = 0
  let reads = 0
  let jsonCalls = 0
  let evaluationResolved = false
  let requests = 0
  let responses = 0
  const readiness = options.readiness ?? { ready: true, state: 1, time: 15, duration: 86400, playingMs: 2300 }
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
    off: (event, handler) => {
      assert.equal(listeners.get(event), handler)
      listeners.delete(event)
    },
    waitForFunction: async (predicate, arg, { timeout }) => {
      assert.equal(timeout, 8000, 'readiness budget')
      assert.equal(allowedProgressPositionPages.has(page), false, 'readiness writes disabled')
      if (!predicate(arg)) throw new Error('synthetic readiness timeout')
    },
    goto: async () => {
      assert.equal(allowedProgressPositionPages.has(page), false, 'navigation writes disabled')
      navigations++
    },
    waitForLoadState: async () => {},
    waitForTimeout: async () => {},
    getByRole: () => ({ isVisible: async () => true, click: async () => {} }),
    locator: () => ({ waitFor: async () => {} }),
    evaluate: async (fn, value) => {
      if (value === undefined) {
        assert.equal(allowedProgressPositionPages.has(page), false, 'diagnostic writes disabled')
        if (options.diagnostic === 'stalled') return new Promise(() => {})
        if (options.diagnostic === 'rejected') throw new Error('synthetic diagnostic failure')
        return fn()
      }
      assert.equal(allowedProgressPositionPages.has(page), true, 'restore write enabled')
      const emitRequest = () => {
        if (options.delayed) assert.equal(evaluationResolved, true, 'request after evaluate resolves')
        assert.equal(allowedProgressPositionPages.has(page), true, 'request write enabled')
        requests++
        // Ignore wrong position, string position, foreign origin and other paths.
        for (const other of [
          { ...request, postDataJSON: () => ({ positionSeconds: 13 }) },
          { ...request, postDataJSON: () => ({ positionSeconds: '12' }) },
          { ...request, url: () => 'https://other.invalid/api/progress-position' },
          { ...request, url: () => 'https://qa.invalid/api/other' },
        ]) {
          listeners.get('request')(other)
          listeners.get('response')({ ...response, request: () => other })
        }
        listeners.get('request')(request)
        listeners.get('response')({ ...response, request: () => ({ ...request }) })
        const emitResponse = () => {
          assert.equal(allowedProgressPositionPages.has(page), true, 'own response write enabled')
          responses++
          listeners.get('response')(response)
        }
        if (!options.missingResponse) {
          if (options.delayed) setTimeout(emitResponse, 30)
          else emitResponse()
        }
      }
      sandbox.window.__ytMockControl.seekTo = (s) => assert.equal(s, 12, 'seek to numeric S0')
      sandbox.window.__ytMockControl.pause = () => {
        if (!options.missingRequest) {
          if (options.delayed) setTimeout(emitRequest, 30)
          else emitRequest()
        }
      }
      fn(value)
      evaluationResolved = true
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
    window: { __ytMockControl: { restoreReadiness: () => readiness } },
    setTimeout: (fn, ms) => {
      assert.ok(ms === 500 || ms === 3000 || ms === 8000, 'documented diagnostic, JSON or request budget')
      const timer = setTimeout(fn, ms)
      timers.add(timer)
      return timer
    },
    clearTimeout: (timer) => { clearTimeout(timer); timers.delete(timer) },
    parseStartFromIframe: async () => {
      assert.equal(navigations, 2, 'fresh load precedes start read')
      assert.equal(allowedProgressPositionPages.has(page), false, 'verification writes disabled')
      reads++
      return observedStart
    },
  }
  const before = Date.now()
  const result = await vm.runInNewContext(`(async () => { ${helpers}; ${cleanup}; return caseResult })()`, sandbox)
  const earlyFailure = options.missingRequest || options.missingResponse || readiness.state !== 1 || !readiness.ready || readiness.playingMs < 2200
  assert.equal(navigations, earlyFailure ? 1 : 2)
  assert.equal(reads, earlyFailure ? 0 : 1)
  assert.equal(jsonCalls, earlyFailure ? 0 : 1)
  assert.equal(timers.size, 0, 'all deadline timers cleared')
  assert.equal(allowedProgressPositionPages.size, 0)
  assert.equal(listeners.size, 0, 'request/response listeners removed')
  assert.ok(result.detail.includes('original case failed'), 'original failure retained')
  if (options.missingRequest || options.missingResponse) {
    await new Promise(resolve => setTimeout(resolve, 20))
    assert.equal(allowedProgressPositionPages.has(page), false, 'late writes remain disabled after deadline')
  }
  return { result, requests, responses, elapsed: Date.now() - before }
}

for (const observedStart of [12, 29]) {
  test(`403 reports persisted start=${observedStart} and fails`, async () => {
    const { result } = await runCleanup(403, async () => ({}), observedStart)
    assert.equal(result.ok, false)
    assert.match(result.detail, /original case failed; RESTORE FAILED: Restore POST status=403 json=ok;/)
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
  assert.equal(result.detail, 'original case failed; cleanup restore verified')
})

test('delayed request and own response retain write permission after evaluate', async () => {
  const { result, requests, responses } = await runCleanup(200, async () => ({}), 12, { delayed: true })
  assert.equal(requests, 1)
  assert.equal(responses, 1)
  assert.equal(result.detail, 'original case failed; cleanup restore verified')
})

for (const missing of ['missingRequest', 'missingResponse']) {
  test(`${missing} expires the shared deadline and closes writes`, { timeout: 10000 }, async () => {
    const { result, elapsed } = await runCleanup(200, async () => ({}), 12, { [missing]: true })
    assert.equal(result.ok, false)
    assert.ok(elapsed >= 7900 && elapsed < 9500, `bounded completion: ${elapsed} ms`)
    assert.match(result.detail, /Restore timeout after 8000ms: expected positionSeconds=12/)
    assert.ok(result.detail.includes(missing === 'missingRequest' ? 'no matching progress-position request' : 'no response for matched request'))
  })
}

for (const readiness of [
  { ready: false, state: -2, time: null, duration: null, playingMs: 0 },
  { ready: true, state: 2, time: 12, duration: 86400, playingMs: 0 },
  { ready: true, state: 1, time: 12.1, duration: 86400, playingMs: 100 },
]) {
  test(`readiness failure reports state=${readiness.state} playingMs=${readiness.playingMs}`, async () => {
    const { result, requests } = await runCleanup(200, async () => ({}), 12, { readiness })
    assert.equal(requests, 0)
    assert.match(result.detail, /RESTORE FAILED: Restore readiness timeout:/)
    assert.ok(result.detail.includes(`state=${readiness.state} time=${readiness.time}`))
  })
}


for (const diagnostic of ['stalled', 'rejected']) {
  test(`readiness failure with ${diagnostic} diagnostics stays bounded and keeps writes closed`, { timeout: 5000 }, async () => {
    const { result, requests, responses, elapsed } = await runCleanup(200, async () => ({}), 12, {
      readiness: { ready: true, state: 2, time: 12, duration: 86400, playingMs: 0 },
      diagnostic,
    })
    assert.ok(elapsed < 2000, `well below 5000ms hang budget: ${elapsed} ms`)
    if (diagnostic === 'stalled') assert.ok(elapsed >= 450, `diagnostic deadline elapsed: ${elapsed} ms`)
    assert.equal(result.ok, false)
    assert.equal(requests, 0, 'no restore request after readiness failure')
    assert.equal(responses, 0)
    assert.match(result.detail, /RESTORE FAILED: Restore readiness timeout: ready=false state=-2 time=null duration=null playingMs=0/)
  })
}


test('delayed non-200 still fails when fresh load equals S0', async () => {
  const { result } = await runCleanup(503, async () => ({}), 12, { delayed: true })
  assert.equal(result.ok, false)
  assert.match(result.detail, /Restore POST status=503 json=ok; fresh-load start=12 expected=12/)
})
