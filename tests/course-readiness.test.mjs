import assert from 'node:assert/strict'
import test from 'node:test'
import { hasReadyLesson, needsPublicationCheck } from '../collections/course-readiness.ts'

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
