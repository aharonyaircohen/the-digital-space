import assert from 'node:assert/strict'
import test from 'node:test'
import { registerHooks } from 'node:module'

// Next resolves this TypeScript import without an extension; Node's native
// type-stripper does not. Limit the test resolver to the one checked-in import.
const readinessSource = new URL('../collections/course-readiness.ts', import.meta.url)
const hook = registerHooks({
  resolve(specifier, context, nextResolve) {
    return nextResolve(
      context.parentURL === readinessSource.href && specifier === './youtube-url'
        ? './youtube-url.ts'
        : specifier,
      context,
    )
  },
})
const { hasReadyLesson, needsPublicationCheck } = await import(readinessSource.href)
hook.deregister()

test('draft saves stay available; first publication or a format change requires readiness', () => {
  assert.equal(needsPublicationCheck('create', {state: 'draft'}), false)
  assert.equal(needsPublicationCheck('update', {}, {state: 'draft'}), false)
  assert.equal(needsPublicationCheck('create', {state: 'published'}), true)
  assert.equal(needsPublicationCheck('update', {state: 'published'}, {state: 'draft'}), true)
  assert.equal(needsPublicationCheck('update', {}, {state: 'published', format: 'video'}), false)
  assert.equal(needsPublicationCheck('update', {format: 'document'}, {state: 'published', format: 'video'}), true)
  assert.equal(needsPublicationCheck('update', {state: 'draft', format: 'document'}, {state: 'published', format: 'video'}), false)
})

test('an empty or incompatible lesson does not make a course ready', () => {
  const video = {youtubeUrl: 'https://youtu.be/Aa000000001'}
  const document = {body: {root: {children: [{type: 'paragraph'}]}}}
  assert.equal(hasReadyLesson('video', []), false)
  assert.equal(hasReadyLesson('video', [document, {youtubeUrl: 'https://example.invalid/video'}]), false)
  assert.equal(hasReadyLesson('video', [document, video]), true)
  assert.equal(hasReadyLesson('document', [video, {body: {root: {children: []}}}]), false)
  assert.equal(hasReadyLesson('document', [video, document]), true)
})

test('published courses can save partial edits or repeat the current format without rechecking', () => {
  const previous = { state: 'published', format: 'document' }
  assert.equal(needsPublicationCheck('update', undefined, previous), false)
  assert.equal(needsPublicationCheck('update', { state: 'published', format: 'document' }, previous), false)
  assert.equal(needsPublicationCheck('update', { format: 'video' }, previous), true)
})

test('partial document structures cannot publish without a usable lesson later in the list', () => {
  const incomplete = [{}, { body: null }, { body: {} }, { body: { root: {} } }, { body: { root: { children: [] } } }]
  assert.equal(hasReadyLesson('document', incomplete), false)
  assert.equal(hasReadyLesson('document', [
    ...incomplete,
    { body: { root: { children: [{ type: 'paragraph' }] } } },
  ]), true)
})
