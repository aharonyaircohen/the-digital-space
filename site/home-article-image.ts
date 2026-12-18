import type {SiteArticle} from '../payload-types.ts'
import {articlePreviewURL} from './article-preview.ts'

type HomeArticle = Pick<SiteArticle, 'title' | 'sourceId' | 'topic' | 'hero'>

// A populated image upload is preferred; unresolved IDs and attachments use the
// existing editorial preview. Article previews intentionally allow repeat images.
export function homeArticleEntry(article: HomeArticle) {
  const hero = article.hero
  const image = hero && typeof hero === 'object' && hero.mimeType?.startsWith('image/') && hero.url?.trim()
    ? hero.url : articlePreviewURL(article.topic)
  return {title: article.title, body: article.topic, href: '/articles/' + article.sourceId,
    linkLabel: article.title, image, imageAlt: ''}
}
