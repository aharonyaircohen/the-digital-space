import assert from 'node:assert/strict'
import {mkdtemp} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import test from 'node:test'
import {createRequire} from 'node:module'
import {Window} from 'happy-dom'

const require = createRequire(import.meta.url)
const root = new URL('../', import.meta.url).pathname
const out = await mkdtemp(join(tmpdir(), 'lesson-placement-'))

await require('esbuild').build({
  absWorkingDir: root,
  entryPoints: ['tests/lesson-placement-surveys-lifecycle-fixture.tsx'],
  outfile: join(out, 'fixture.mjs'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  jsx: 'automatic',
  alias: {
    'next/navigation': join(root, 'tests/lesson-placement-surveys-router-mock.mjs'),
  },
  define: {'process.env.NODE_ENV': '"test"'},
  logLevel: 'silent',
})

async function waitFor(predicate, label = 'state did not settle') {
  for (let i = 0; i < 120; i++) {
    if (predicate()) return
    await new Promise(r => setTimeout(r, 20))
  }
  assert.fail(label)
}

function jsonResponse(body, status = 200) {
  return {ok: status >= 200 && status < 300, status, json: async () => body}
}

function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return {promise, resolve, reject}
}

async function setup() {
  const window = new Window({url: 'https://test.example.invalid/learn/1/1', width: 390, height: 844})
  const {document} = window
  document.documentElement.dir = 'rtl'
  document.documentElement.lang = 'he'
  const prev = {}
  for (const key of ['window', 'document', 'HTMLElement', 'HTMLButtonElement', 'HTMLInputElement', 'HTMLFormElement', 'Node', 'Element', 'Document', 'DocumentFragment', 'Event', 'CustomEvent', 'MouseEvent', 'SubmitEvent', 'CSSStyleSheet', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
    prev[key] = globalThis[key]
    Object.defineProperty(globalThis, key, {
      configurable: true, writable: true,
      value: key === 'window' ? window
        : key === 'document' ? document
        : key === 'getComputedStyle' ? window.getComputedStyle.bind(window)
        : key === 'requestAnimationFrame' ? (cb => window.setTimeout(cb, 0))
        : key === 'cancelAnimationFrame' ? (id => window.clearTimeout(id))
        : window[key],
    })
  }
  globalThis.__ROUTER_CALLS = []
  const fetchCalls = []
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url, init = {}) => {
    const entry = {url: String(url), init, deferred: deferred()}
    fetchCalls.push(entry)
    return entry.deferred.promise
  }
  const fixture = await import(pathToFileURL(join(out, 'fixture.mjs')).href + `?t=${Date.now()}`)
  const node = document.createElement('div')
  document.body.append(node)
  return {
    window, document, node, fixture, fetchCalls,
    async close() {
      fixture.unmount()
      for (const call of fetchCalls) call.deferred.reject(new Error('Fixture closed'))
      await new Promise(resolve => setTimeout(resolve, 0))
      await window.happyDOM.close()
      for (const [key, value] of Object.entries(prev)) {
        if (value === undefined) delete globalThis[key]
        else Object.defineProperty(globalThis, key, {configurable: true, writable: true, value})
      }
      globalThis.fetch = originalFetch
      delete globalThis.__ROUTER_CALLS
    },
  }
}

function placement(id, {required = true, thanks = 'Fixture thanks', token = `tok-${id}`} = {}) {
  return {
    placement: {
      id, course_id: 1, lesson_id: 1, stage: 'before', required,
      title: `Survey ${id}`, intro: 'Fixture intro', thanks, submit_label: 'Fixture submit', token,
      raw_questions: [{kind: 'text', label: 'Fixture question', required: true}],
    },
    response: null,
  }
}

function answered(id, {token = `tok-${id}`} = {}) {
  return {
    placement: {
      id, course_id: 1, lesson_id: 1, stage: 'before', required: true,
      title: `Survey ${id}`, intro: '', thanks: 'Fixture thanks', submit_label: 'Fixture submit', token,
      raw_questions: [],
    },
    response: {title: `Survey ${id}`, questions: [{label: 'Fixture question'}], answers: ['Fixture answer']},
  }
}

function findButton(document, text) {
  return [...document.querySelectorAll('button')].find(b => b.textContent?.includes(text))
}

function findTextarea(document) {
  return document.querySelector('textarea')
}

async function typeInto(window, el, value) {
  el.focus()
  // Bypass React's value tracker so the input event represents user typing.
  Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set.call(el, value)
  el.dispatchEvent(new window.Event('input', {bubbles: true}))
  el.dispatchEvent(new window.Event('change', {bubbles: true}))
}

test('submit with thanks then Continue refetches and shows answered response without remount', async () => {
  const view = await setup()
  try {
    view.fixture.mount(view.node, {course: 1, lesson: 1})
    await waitFor(() => view.fetchCalls.length === 1, 'initial list fetch')
    assert.match(view.fetchCalls[0].url, /survey-placement-list\?course=1&lesson=1/)
    view.fetchCalls[0].deferred.resolve(jsonResponse([placement(10)]))

    await waitFor(() => findTextarea(view.document), 'form rendered')
    await typeInto(view.window, findTextarea(view.document), 'Fixture input')
    findButton(view.document, 'Fixture submit').click()

    await waitFor(() => view.fetchCalls.length === 2, 'submit fetch')
    assert.match(view.fetchCalls[1].url, /survey-placement-submit/)
    const body = JSON.parse(view.fetchCalls[1].init.body)
    assert.equal(body.assignment, 10)
    assert.equal(body.skip, false)
    view.fetchCalls[1].deferred.resolve(jsonResponse({ok: true}))

    await waitFor(() => findButton(view.document, 'המשך'), 'thanks shown')
    assert.ok(view.document.body.textContent.includes('Fixture thanks'))
    assert.equal(view.fetchCalls.length, 2, 'no refetch before Continue')

    findButton(view.document, 'המשך').click()
    await waitFor(() => view.fetchCalls.length === 3, 'refetch after continue')
    assert.match(view.fetchCalls[2].url, /survey-placement-list\?course=1&lesson=1/)
    view.fetchCalls[2].deferred.resolve(jsonResponse([answered(10)]))

    await waitFor(() => !findTextarea(view.document) && view.document.body.textContent.includes('Fixture answer'), 'answered response rendered')
    assert.ok(!view.document.body.textContent.includes('Fixture intro'))
    assert.deepEqual(globalThis.__ROUTER_CALLS, [['refresh']])
  } finally {
    await view.close()
  }
})

test('optional skip refetches and router.refresh fallback runs', async () => {
  const view = await setup()
  try {
    view.fixture.mount(view.node, {course: 1, lesson: 1})
    await waitFor(() => view.fetchCalls.length === 1)
    view.fetchCalls[0].deferred.resolve(jsonResponse([placement(20, {required: false, thanks: 'Fixture thanks'})]))

    await waitFor(() => findButton(view.document, 'המשך'), 'skip button rendered')
    // skip button has formNoValidate and value=skip; click it
    findButton(view.document, 'המשך').click()

    await waitFor(() => view.fetchCalls.length === 2, 'skip submit')
    const body = JSON.parse(view.fetchCalls[1].init.body)
    assert.equal(body.skip, true)
    assert.equal(body.assignment, 20)
    view.fetchCalls[1].deferred.resolve(jsonResponse({ok: true}))

    // skip path: no thanks, calls onComplete + router.refresh, then refetch
    await waitFor(() => view.fetchCalls.length === 3, 'refetch after skip')
    assert.match(view.fetchCalls[2].url, /survey-placement-list\?course=1&lesson=1/)
    view.fetchCalls[2].deferred.resolve(jsonResponse([answered(20)]))
    await waitFor(() => !findTextarea(view.document) && view.document.body.textContent.includes('Fixture answer'))
    assert.deepEqual(globalThis.__ROUTER_CALLS, [['refresh']])
  } finally {
    await view.close()
  }
})

test('no-thanks success refetches (completion callback) and keeps router.refresh fallback', async () => {
  const view = await setup()
  try {
    view.fixture.mount(view.node, {course: 1, lesson: 1})
    await waitFor(() => view.fetchCalls.length === 1)
    // no thanks text => after successful submit it should take assignment branch (not thanks screen)
    view.fetchCalls[0].deferred.resolve(jsonResponse([placement(30, {thanks: ''})]))

    await waitFor(() => findTextarea(view.document))
    await typeInto(view.window, findTextarea(view.document), 'Fixture input')
    findButton(view.document, 'Fixture submit').click()

    await waitFor(() => view.fetchCalls.length === 2)
    view.fetchCalls[1].deferred.resolve(jsonResponse({ok: true}))

    await waitFor(() => view.fetchCalls.length === 3, 'refetch after no-thanks submit')
    assert.match(view.fetchCalls[2].url, /survey-placement-list\?course=1&lesson=1/)
    // no thanks screen shown
    assert.equal(findButton(view.document, 'המשך'), undefined)
    assert.deepEqual(globalThis.__ROUTER_CALLS, [['refresh']])
    view.fetchCalls[2].deferred.resolve(jsonResponse([answered(30)]))
    await waitFor(() => !findTextarea(view.document) && view.document.body.textContent.includes('Fixture answer'))
  } finally {
    await view.close()
  }
})

test('stale in-flight list response is ignored after lesson change', async () => {
  const view = await setup()
  try {
    view.fixture.mount(view.node, {course: 1, lesson: 1})
    await waitFor(() => view.fetchCalls.length === 1, 'lesson 1 fetch')
    const lesson1 = view.fetchCalls[0]

    // switch lesson before lesson 1 resolves
    view.fixture.update({course: 1, lesson: 2})
    await waitFor(() => view.fetchCalls.length === 2, 'lesson 2 fetch')
    const lesson2 = view.fetchCalls[1]
    assert.match(lesson2.url, /lesson=2/)

    // resolve lesson 2 first
    lesson2.deferred.resolve(jsonResponse([placement(200)]))
    await waitFor(() => view.document.body.textContent.includes('Survey 200'))

    // late lesson 1 response must not overwrite lesson 2
    lesson1.deferred.resolve(jsonResponse([placement(100)]))
    await new Promise(r => setTimeout(r, 60))
    assert.ok(view.document.body.textContent.includes('Survey 200'))
    assert.ok(!view.document.body.textContent.includes('Survey 100'))
  } finally {
    await view.close()
  }
})

test('stale refetch response is ignored after lesson change', async () => {
  const view = await setup()
  try {
    view.fixture.mount(view.node, {course: 1, lesson: 1})
    await waitFor(() => view.fetchCalls.length === 1)
    view.fetchCalls[0].deferred.resolve(jsonResponse([placement(40, {thanks: ''})]))
    await waitFor(() => findTextarea(view.document))
    await typeInto(view.window, findTextarea(view.document), 'ok')
    findButton(view.document, 'Fixture submit').click()
    await waitFor(() => view.fetchCalls.length === 2)
    view.fetchCalls[1].deferred.resolve(jsonResponse({ok: true}))

    // refetch started for lesson 1
    await waitFor(() => view.fetchCalls.length === 3, 'refetch started')
    const refetchLesson1 = view.fetchCalls[2]
    assert.match(refetchLesson1.url, /lesson=1/)

    // switch to lesson 2 while refetch in-flight
    view.fixture.update({course: 1, lesson: 2})
    await waitFor(() => view.fetchCalls.length === 4, 'lesson 2 fetch')
    const lesson2 = view.fetchCalls[3]
    assert.match(lesson2.url, /lesson=2/)

    // stale refetch resolves with answered lesson 1 data - must be ignored
    refetchLesson1.deferred.resolve(jsonResponse([answered(40)]))
    await new Promise(r => setTimeout(r, 60))
    // lesson 2 hasn't resolved yet, so nothing from lesson 1 should show
    assert.ok(!view.document.body.textContent.includes('Survey 40'))

    lesson2.deferred.resolve(jsonResponse([placement(50)]))
    await waitFor(() => view.document.body.textContent.includes('Survey 50'))
    assert.ok(!view.document.body.textContent.includes('Survey 40'))
  } finally {
    await view.close()
  }
})

for (const status of [409, 500]) test(`failed submission (${status}) keeps the form retryable without completion`, async () => {
  const view = await setup()
  try {
    view.fixture.mount(view.node, {course: 1, lesson: 1})
    await waitFor(() => view.fetchCalls.length === 1)
    view.fetchCalls[0].deferred.resolve(jsonResponse([placement(60, {thanks: ''})]))
    await waitFor(() => findTextarea(view.document))
    await typeInto(view.window, findTextarea(view.document), 'Fixture input')
    findButton(view.document, 'Fixture submit').click()
    await waitFor(() => view.fetchCalls.length === 2)
    view.fetchCalls[1].deferred.resolve(jsonResponse({}, status))
    await waitFor(() => {
      const button = findButton(view.document, 'Fixture submit')
      return button && !button.disabled
    })
    assert.equal(view.fetchCalls.length, 2, 'failure does not trigger a list fetch')
    assert.deepEqual(globalThis.__ROUTER_CALLS, [])
    findButton(view.document, 'Fixture submit').click()
    await waitFor(() => view.fetchCalls.length === 3)
    assert.equal(view.fetchCalls[2].init.method, 'POST', 'retry submits again')
    view.fetchCalls[2].deferred.resolve(jsonResponse({ok: true}))
    await waitFor(() => view.fetchCalls.length === 4)
    view.fetchCalls[3].deferred.resolve(jsonResponse([answered(60)]))
    await waitFor(() => !findTextarea(view.document))
  } finally { await view.close() }
})

test('changing course hides the previous placement even with the same lesson id', async () => {
  const view = await setup()
  try {
    view.fixture.mount(view.node, {course: 1, lesson: 1})
    await waitFor(() => view.fetchCalls.length === 1)
    view.fetchCalls[0].deferred.resolve(jsonResponse([placement(70)]))
    await waitFor(() => findTextarea(view.document))
    view.fixture.update({course: 2, lesson: 1})
    await waitFor(() => view.fetchCalls.length === 2)
    assert.equal(findTextarea(view.document), null)
    assert.match(view.fetchCalls[1].url, /course=2&lesson=1/)
    view.fetchCalls[1].deferred.resolve(jsonResponse([]))
  } finally { await view.close() }
})
