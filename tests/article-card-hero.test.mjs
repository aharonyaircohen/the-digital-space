import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {Window} from 'happy-dom'
import {articleCardData} from '../site/article-card-data.ts'
import {articlePreviewURL} from '../site/article-preview.ts'

const require = createRequire(import.meta.url)
const root = new URL('..', import.meta.url).pathname
const built = await require('esbuild').build({
  absWorkingDir: root,
  stdin: {contents: `import React from 'react';import {renderToReadableStream,renderToStaticMarkup} from 'react-dom/server';import {ArticleCards} from './site/article-cards';import {ArticleList} from './site/article-pages';export const cards=a=>renderToStaticMarkup(<ArticleCards articles={a}/>);export const list=async articles=>{globalThis.__HERO_ARTICLES=articles;const s=await renderToReadableStream(await ArticleList({}));await s.allReady;return new Response(s).text()};`, resolveDir: root, loader: 'tsx'},
  bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
  jsx: 'automatic', loader: {'.css': 'empty'}, logLevel: 'silent',
  plugins: [{name: 'read-only-articles', setup(b) {
    b.onLoad({filter: /site\/data\.ts$/}, () => ({contents: 'export const sitePayload=async()=>({find:async q=>{if(q.depth!==1||q.overrideAccess!==false||q.draft!==false)throw Error("published populated read required");return {docs:globalThis.__HERO_ARTICLES}}});', loader: 'js'}))
  }}],
})
const mod = {exports: {}}
new Function('module', 'exports', 'require', built.outputFiles[0].text)(mod, mod.exports, require)
const base = {id: 30, sourceId: 5008, title: 'Article', topic: 'תודעה', publishedAt: '2026-12-18'}
const hero = {id: 43, url: '/media/hero.png', width: 1280, height: 720, mimeType: 'image/png', filename: 'private-metadata.png'}

function checkImage(html, expected, uploaded) {
  const w = new Window()
  try {
    w.document.body.innerHTML = html
    const image = w.document.querySelector('.article-preview img')
    assert.equal(image.getAttribute('src'), expected)
    assert.equal(image.getAttribute('alt'), '')
    assert.equal(image.getAttribute('width'), uploaded ? '1280' : '800')
    assert.equal(image.getAttribute('height'), uploaded ? '720' : '500')
    assert.equal(image.parentElement.classList.contains('article-preview-upload'), uploaded)
    assert.equal(image.closest('a').getAttribute('href'), '/articles/5008')
  } finally {w.happyDOM.abort()}
}

test('ArticleCards uses uploaded hero dimensions and projects only preview fields', () => {
  const preview = articleCardData({...base, hero, body: 'private body', assets: {private: 9}})
  assert.deepEqual(preview, {...base, hero: {url: '/media/hero.png', width: 1280, height: 720}})
  checkImage(mod.exports.cards([preview]), hero.url, true)
})

test('ArticleList retains the populated hero across the client search boundary', async () => {
  checkImage(await mod.exports.list([{...base, hero, body: 'Body'}]), hero.url, true)
})

test('absent, unpopulated, unusable and non-image hero media use the topic fallback', () => {
  for (const hero of [undefined, null, 43, {url: null}, {url: ''}, {url: '/file.pdf', mimeType: 'application/pdf'}]) {
    checkImage(mod.exports.cards([articleCardData({...base, hero})]), articlePreviewURL(base.topic), false)
  }
})

test('missing or invalid media dimensions leave intrinsic image sizing intact', () => {
  for (const dimensions of [{}, {width: 0, height: 720}, {width: 1280, height: -1}]) {
    const preview = articleCardData({...base, hero: {url: hero.url, ...dimensions}})
    assert.deepEqual(preview.hero, {url: hero.url})
    assert.ok(mod.exports.cards([preview]).includes('article-preview-upload'))
  }
})
