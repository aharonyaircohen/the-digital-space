import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {Window} from 'happy-dom'
const require = createRequire(import.meta.url)
const root = new URL('..', import.meta.url).pathname
const built = await require('esbuild').build({
  stdin: {contents: `import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {SectionRenderer} from './site/renderer';export const html=section=>renderToStaticMarkup(<SectionRenderer section={section} path="/"/>);`, resolveDir: root, loader: 'tsx'},
  bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', jsx: 'automatic', loader: {'.css': 'empty'},
  plugins: [{name: 'inert-site-data', setup(b) {
    b.onLoad({filter: /site\/data\.ts$/}, () => ({contents: 'export const loadCatalogEntries=async()=>[];export const loadLatestArticles=async()=>[];export const loadSitePage=async()=>null;', loader: 'js'}))
    b.onLoad({filter: /site\/motion\.tsx$/}, () => ({contents: 'export const SiteMotion=()=>null', loader: 'js'}))
  }}],
})
const mod = {exports: {}}
new Function('module', 'exports', 'require', built.outputFiles[0].text)(mod, mod.exports, require)
const entry = {title: 'כותרת מלאה עם "מירכאות" & 2026', body: 'מים', href: '/articles/5008'}

test('home article action is concise while its accessible name retains the escaped full headline', () => {
  const window = new Window()
  try {
    window.document.body.innerHTML = mod.exports.html({type: 'cards', note: 'source:articles', entries: [{...entry, linkLabel: entry.title}]})
    const action = window.document.querySelector('.site-article-card a')
    assert.equal(action.firstChild.textContent, 'לקריאה')
    assert.equal(action.getAttribute('aria-label'), 'לקריאה: ' + entry.title)
    assert.equal(action.getAttribute('href'), entry.href)
    assert.equal(action.querySelector('span').getAttribute('aria-hidden'), 'true')
    assert.equal(window.document.querySelector('h3').textContent, entry.title)
  } finally {window.happyDOM.abort()}
})

test('other shared cards retain their configured action label and headline fallback', () => {
  const window = new Window()
  try {
    for (const linkLabel of ['Existing action', undefined]) {
      window.document.body.innerHTML = mod.exports.html({type: 'cards', entries: [{...entry, linkLabel}]})
      const action = window.document.querySelector('.site-card a')
      assert.equal(action.firstChild.textContent, linkLabel || entry.title)
      assert.equal(action.hasAttribute('aria-label'), false)
    }
  } finally {window.happyDOM.abort()}
})
