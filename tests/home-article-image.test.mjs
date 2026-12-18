import test from 'node:test'
import assert from 'node:assert/strict'
import {homeArticleEntry} from '../site/home-article-image.ts'
import {articlePreviewURL} from '../site/article-preview.ts'

const article = {sourceId: 42, title: 'Article title', topic: 'מים'}
test('home article uses its populated hero image and preserves its destination and copy', () => {
  assert.deepEqual(homeArticleEntry({...article, hero: {url: '/cover.webp', mimeType: 'image/webp'}}), {
    title: article.title, body: article.topic, href: '/articles/42', linkLabel: article.title, image: '/cover.webp', imageAlt: '',
  })
})
test('missing, unresolved, empty, and non-image heroes retain the editorial fallback on every card', () => {
  for (const hero of [undefined, null, 12, {}, {url: ''}, {url: ' ', mimeType: 'image/png'}, {url: '/file.pdf', mimeType: 'application/pdf'}]) {
    assert.equal(homeArticleEntry({...article, hero}).image, articlePreviewURL(article.topic))
  }
  assert.equal(homeArticleEntry(article).image, homeArticleEntry({...article, sourceId: 43}).image)
})
