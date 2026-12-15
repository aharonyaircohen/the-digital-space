import test from 'node:test'
import assert from 'node:assert/strict'
import {mountCourseEmailPreview, previewResponse, closingReason} from './helpers/course-email-preview-render.mjs'

test('actual preview component shows the exact supplied held closing-survey reason after submit and opening details', async () => {
  const view = await mountCourseEmailPreview()
  try {
    assert.equal(view.document.querySelector('[role=note]'), null)
    await view.submit()
    assert.equal(view.document.querySelector('details').open, true)
    assert.equal(view.document.querySelector('[role=note]')?.textContent, closingReason)
    assert.equal(view.calls.length, 1)
    assert.match(view.calls[0].url, /^\/admin\/api\/email-course-preview\?/)
    assert.equal(view.calls[0].options.cache, 'no-store')
  } finally {await view.close()}
})

test('actual preview component renders the supplied held day-N reason as text', async () => {
  const heldReason = 'recording not published yet'
  const view = await mountCourseEmailPreview({response: previewResponse({key: 'day-7', heldReason})})
  try {
    await view.submit()
    assert.equal(view.document.querySelector('[role=note]')?.textContent, heldReason)
    assert.equal(view.document.querySelectorAll('[role=note]').length, 1)
  } finally {await view.close()}
})

test('actual preview omits the warning for ready, missing and empty reasons', async () => {
  for (const overrides of [{delivery: 'ready'}, {heldReason: undefined}, {heldReason: null}, {heldReason: ''}, {heldReason: '   '}]) {
    const view = await mountCourseEmailPreview({response: previewResponse(overrides)})
    try {await view.submit(); assert.equal(view.document.querySelector('[role=note]'), null)} finally {await view.close()}
  }
})

test('actual preview denies non-admin and disabled users without fetching', async () => {
  for (const user of [null, {role: 'learner'}, {role: 'admin', disabled: true}]) {
    const view = await mountCourseEmailPreview({user})
    try {assert.equal(view.document.body.textContent, ''); assert.equal(view.calls.length, 0)} finally {await view.close()}
  }
})

test('actual preview handles failed fetch, refused response and empty previews', async () => {
  for (const options of [{reject: true}, {ok: false, response: {status: 403, previews: []}}, {response: {status: 200, previews: []}}]) {
    const view = await mountCourseEmailPreview(options)
    try {
      await view.submit()
      assert.equal(view.document.querySelectorAll('details').length, 0)
      assert.equal(!!view.document.querySelector('[role=alert]'), !!(options.reject || options.ok === false))
      assert.equal(view.document.querySelector('[role=note]'), null)
    } finally {await view.close()}
  }
})
