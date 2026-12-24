import assert from 'node:assert/strict'
import test from 'node:test'
import { adjacentLessons, lessonHref, lessonBody, lessonOutline } from '../app/(learner)/_components/lesson-presentation.ts'

const video = { id: 51, title: 'Video', videoId: 'abcdefghijk' }
const written = { id: 7, title: 'Written' }
const final = { id: 103, title: 'Final', videoId: 'lmnopqrstuv' }

test('adjacency follows full authorized order across mixed lessons, never ID arithmetic or wrapping', () => {
  const all = [video, written, final]
  assert.deepEqual(adjacentLessons(all, 51), { previous: null, next: written })
  assert.deepEqual(adjacentLessons(all, 7), { previous: video, next: final })
  assert.deepEqual(adjacentLessons(all, 103), { previous: written, next: null })
  for (const [sequence, id] of [[[], 51], [all, 999], [[video], 51]]) {
    assert.deepEqual(adjacentLessons(sequence, id), { previous: null, next: null })
  }
  assert.deepEqual(adjacentLessons([video, final], 51), { previous: null, next: final }, 'hidden neighbor absent from caller sequence')
  assert.equal(lessonHref(4, video), '/learn/4?lesson=51')
  assert.equal(lessonHref(4, written), '/learn/4/7')
  assert.equal(lessonHref(4, { ...video, videoId: 'invalid' }), '/learn/4/51')
})

const text = value => ({ type: 'text', version: 1, text: value })
const para = (...children) => ({ type: 'paragraph', version: 1, children })
const body = (...children) => ({ root: { type: 'root', version: 1, children, direction: 'rtl', format: '', indent: 0 } })
test('empty bodies reserve nothing, while edge-empty paragraphs are trimmed without mutating stored prose', () => {
  for (const input of [null, undefined, body(), body(para()), body(para(text(' \n\u200B')), para({type: 'linebreak'}))]) assert.equal(lessonBody(input), null)
  const input = body(para(), para(text('Approved prose')), para(), para(text('Second paragraph')), para(text(' ')))
  const before = structuredClone(input)
  assert.deepEqual(lessonBody(input).root.children, input.root.children.slice(1, 4))
  assert.deepEqual(input, before)
  for (const node of [{type: 'horizontalrule'}, {type: 'upload', value: {id: 5}}, {type: 'list', children: [para(text('List item'))]}, {type: 'block', fields: {blockType: 'download'}}]) assert.deepEqual(lessonBody(body(para(), node, para())).root.children, [node])
})

test('route owners share mixed-outline eligibility without changing stored order or text-course routes', () => {
  const rows = [{ ...video, youtubeUrl: 'https://youtu.be/abcdefghijk' }, { ...written, body: body(para(text('Written'))) }, { id: 8, title: 'Ineligible video-only shell' }]
  assert.deepEqual(lessonOutline(rows, true).map(({id}) => id), [51, 7])
  assert.deepEqual(lessonOutline(rows, false).map(lesson => lessonHref(4, lesson)), ['/learn/4/51', '/learn/4/7', '/learn/4/8'])
  assert.equal(lessonOutline(rows, true)[0].videoId, 'abcdefghijk')
  assert.equal(Object.hasOwn(lessonOutline(rows, true)[1], 'body'), false, 'outline does not duplicate written bodies in client props')
})


test('only the matching leading heading is omitted; normalization and inline text preserve CMS data', () => {
  const title='לקריאה ולצפייה נוספת'
  const heading={type:'heading',tag:'h2',version:1,children:[text('  לקריאה\u200f '),text('ולצפייה\n נוספת  ')]}
  const input=body(para(),heading,para(),para(text('תוכן')),heading)
  const before=structuredClone(input)
  assert.deepEqual(lessonBody(input,title).root.children,input.root.children.slice(3))
  assert.deepEqual(input,before)
  assert.deepEqual(lessonBody(input,'כותרת אחרת').root.children,input.root.children.slice(1))
  assert.deepEqual(lessonBody(input).root.children,input.root.children.slice(1))
  assert.equal(lessonBody(body(heading),title),null)
  assert.deepEqual(lessonBody(body(para(text(title))),title).root.children,[para(text(title))])
  assert.deepEqual(lessonBody(body(para(text('תוכן')),heading),title).root.children,[para(text('תוכן')),heading])
  assert.equal(lessonBody(body({...heading,children:[text('Ａ  B')]}),'A B'),null)
})
