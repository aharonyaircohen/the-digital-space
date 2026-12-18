import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {Window} from 'happy-dom'
import {firstParam, cleanQuery, normalizeQuery, titleMatches, hrefWithQuery, queryFromHref, categoryHref} from '../site/article-search-state.ts'

const require = createRequire(import.meta.url)
const root = new URL('..', import.meta.url).pathname

const built = await require('esbuild').build({
  absWorkingDir: root,
  stdin: {
    contents: `import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {ArticleSearch} from './site/article-search';export const html=(props,children)=>renderToStaticMarkup(React.createElement(ArticleSearch,props,children));`,
    resolveDir: root, loader: 'tsx',
  },
  bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
  jsx: 'automatic', loader: {'.css': 'empty'}, logLevel: 'silent',
})
const mod = {exports: {}}
new Function('module', 'exports', 'require', built.outputFiles[0].text)(mod, mod.exports, require)

function parse(html) {
  const window = new Window()
  window.document.body.innerHTML = html
  return window
}
const topics = ['מים', 'תודעה', 'תזונה', 'בריאות']
const articles = [{id:1,sourceId:1001,title:'שקט פנימי',topic:'תודעה',publishedAt:'2026-01-02'},
  {id:2,sourceId:1002,title:'מים',topic:'מים',publishedAt:'2026-01-01'}]

test('repeated and unknown URL params resolve to a single safe value', () => {
  assert.equal(firstParam('מים'), 'מים')
  assert.equal(firstParam(['מים', 'תודעה']), 'מים')
  assert.equal(firstParam([]), undefined)
  assert.equal(firstParam(undefined), undefined)
  assert.equal(cleanQuery(['x']), '')
  assert.equal(normalizeQuery('  English Title  '), 'english title')
})

test('title-only matching trims, ignores case and keeps punctuation intact', () => {
  assert.equal(titleMatches('שקט פנימי', ''), true)
  assert.equal(titleMatches('שקט פנימי', '   '), true)
  assert.equal(titleMatches('שקט פנימי', 'פנימי'), true)
  assert.equal(titleMatches('English Title', 'TITLE'), true)
  assert.equal(titleMatches('שקט פנימי', 'מים'), false)
  assert.equal(titleMatches('שקט פנימי', 'פנימי ומים'), false)
})

test('query updates preserve the category, unknown params, arrays and the hash', () => {
  assert.equal(queryFromHref('/articles?topic=תודעה&q=%D7%9E%D7%99%D7%9D&q=%D7%A9%D7%A7%D7%98'), 'מים')
  assert.equal(queryFromHref('/articles?topic=תודעה#articles'), '')
  const href = hrefWithQuery('/articles?topic=מים&ref=newsletter&q=ישן#articles', 'חדש')
  const url = new URL(href, 'http://articles.local')
  assert.equal(url.searchParams.get('topic'), 'מים')
  assert.equal(url.searchParams.get('ref'), 'newsletter')
  assert.equal(url.searchParams.get('q'), 'חדש')
  assert.equal(url.hash, '#articles')
  const cleared = new URL(hrefWithQuery(href, ''), 'http://articles.local')
  assert.equal(cleared.searchParams.has('q'), false)
  assert.equal(cleared.searchParams.get('topic'), 'מים')
  assert.equal(cleared.searchParams.get('ref'), 'newsletter')
})

test('category links keep the live query and pass through unrecognized params', () => {
  assert.equal(categoryHref({topic: ['מים', 'תודעה'], q: ['שקט'], ref: 'newsletter'}, 'תודעה', 'שקט'),
    '/articles?topic=%D7%AA%D7%95%D7%93%D7%A2%D7%94&q=%D7%A9%D7%A7%D7%98&ref=newsletter')
  assert.equal(categoryHref({topic: 'מים', q: 'שקט'}, undefined, 'שקט'), '/articles?q=%D7%A9%D7%A7%D7%98')
  assert.equal(categoryHref({topic: 'מים'}, undefined, ''), '/articles')
})

test('client search renders a labelled input, a polite live count and accessible reset', () => {
  const window = parse(mod.exports.html({articles, topics, initialQuery: ''}))
  try {
    assert.equal(window.document.querySelectorAll('.article-list li').length, 2)
    const input = window.document.querySelector('.article-search input')
    assert.equal(input.getAttribute('type'), 'search')
    assert.equal(input.value, '')
    const label = window.document.querySelector('.article-search label')
    assert.equal(label.textContent, 'חיפוש לפי כותרת')
    assert.equal(label.getAttribute('for'), input.getAttribute('id'))
    const count = window.document.querySelector('.article-search-count')
    assert.equal(count.textContent.trim(), 'מאמרים: 2')
    assert.equal(count.getAttribute('role'), 'status')
    assert.equal(count.getAttribute('aria-live'), 'polite')
    assert.equal(window.document.querySelectorAll('.article-search-reset').length, 0)
    assert.equal(window.document.querySelectorAll('.article-search-empty').length, 0)
  } finally { window.happyDOM.abort() }
})

test('no results shows the exact reset affordance with a zero count', () => {
  const window = parse(mod.exports.html({articles, topics, initialQuery: 'לא קיים'}))
  try {
    const count = window.document.querySelector('.article-search-count')
    assert.equal(count.textContent.trim(), 'מאמרים: 0')
    assert.equal(window.document.querySelector('.article-search input').value, 'לא קיים')
    const reset = window.document.querySelector('.article-search-reset')
    assert.equal(reset.getAttribute('type'), 'button')
    assert.equal(reset.textContent, 'ניקוי החיפוש')
    assert.equal(window.document.querySelector('.article-search-empty').textContent, 'לא נמצאו מאמרים')
  } finally { window.happyDOM.abort() }
})

test('SSR filters actual cards by both title and category before hydration', () => {
  const window = parse(mod.exports.html({articles, topics, initialQuery:'פנימי', initialTopic:'תודעה'}))
  try {
    assert.equal(window.document.querySelectorAll('.article-list li').length,1)
    assert.equal(window.document.querySelector('.article-list a').getAttribute('href'),'/articles/1001')
    assert.equal(window.document.querySelector('.article-search-count').textContent,'מאמרים: 1')
    for (const link of window.document.querySelectorAll('.article-topics a')) {
      assert.equal(new URL(link.getAttribute('href'),'http://fixture.local').searchParams.get('q'),'פנימי')
    }
  } finally {window.happyDOM.abort()}
})
test('empty category intersection and empty published catalogue both have an empty state', () => {
  for (const props of [{articles,topics,initialQuery:'מים',initialTopic:'תודעה'},{articles:[],topics}]) {
    const window=parse(mod.exports.html(props))
    try {
      assert.equal(window.document.querySelectorAll('.article-list li').length,0)
      assert.equal(window.document.querySelector('.article-search-count').textContent,'מאמרים: 0')
      assert.equal(window.document.querySelector('.article-search-empty').textContent,'לא נמצאו מאמרים')
    } finally {window.happyDOM.abort()}
  }
})
