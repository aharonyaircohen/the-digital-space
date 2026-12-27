import {articlePreviewURL} from './article-preview.ts'
import type {SiteArticle} from '../payload-types.ts'

type HomeArticle = Pick<SiteArticle, 'title' | 'sourceId' | 'topic' | 'hero'>

// Missing and unresolved uploads reserve a decorative slot without a network request.
export function homeArticleEntry(article: HomeArticle, placeholder = true) {
  const hero = article.hero
  const image = hero && typeof hero === 'object' && hero.mimeType?.startsWith('image/') && hero.url?.trim()
    ? hero.url.trim() : placeholder ? '' : articlePreviewURL(article.topic)
  return {title: article.title, body: article.topic, href: '/articles/' + article.sourceId,
    linkLabel: article.title, image, imageAlt: ''}
}
