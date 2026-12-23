import test from 'node:test'
import assert from 'node:assert/strict'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {RichText} from '@payloadcms/richtext-lexical/react'
import {listValidation, listItemValidation} from '../node_modules/@payloadcms/richtext-lexical/dist/features/lists/shared/validate.js'
import {richLessonBody, richBodyText, cleanSourceText} from '../staging/chronic-dehydration-rich-text.mjs'
import {loadPlan} from '../staging/chronic-dehydration-full-import.mjs'
const walk = node => [node, ...(node.children ?? []).flatMap(walk)]

test('all course list nodes satisfy the installed Payload validators and real renderer', () => {
  const plan = loadPlan()
  let lists = 0
  for (const unit of plan.units) {
    for (const node of walk(unit.body.root)) {
      if (node.type === 'list') { assert.equal(listValidation({node}), true); lists++ }
      if (node.type === 'listitem') assert.equal(listItemValidation({node}), true)
    }
    assert.doesNotThrow(() => renderToStaticMarkup(createElement(RichText, {data: unit.body})))
  }
  assert.ok(lists > 0)
})

test('real renderer preserves nested and numbered lists, quotes, and clickable source links', () => {
  const source = '* הורה\n\n  * ילד\n\n* הורה נוסף\n\n1. ראשון\n2. שני\n\n> ציטוט\n\n[מקור](https://example.invalid/reference)'
  const body = richLessonBody(source, {extended: true})
  const html = renderToStaticMarkup(createElement(RichText, {data: body}))
  assert.match(html, /<ul[^>]*>.*<li[^>]*>.*<ul/s)
  assert.match(html, /<ol\b/)
  assert.match(html, /<blockquote\b/)
  assert.match(html, /href="https:\/\/example\.invalid\/reference"/)
  assert.doesNotMatch(html, /\[מקור\]/)
  assert.equal(richBodyText(body), cleanSourceText(source))
})

test('the written closing unit exposes the two approved source URLs as real anchors', () => {
  const unit = loadPlan().units[9]
  const links = walk(unit.body.root).filter(node => node.type === 'link')
  assert.deepEqual(links.map(node => node.fields.url), [
    'https://www.facebook.com/share/v/1BgDN6cGSn/', 'https://youtu.be/cLZEEOZlTzo',
  ])
})
