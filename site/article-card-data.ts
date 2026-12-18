import type {SiteArticle} from '../payload-types'

type CardFields = Pick<SiteArticle, 'id' | 'sourceId' | 'title' | 'topic' | 'publishedAt'>
export type ArticleCardData = CardFields & {
  hero?: {url: string; width?: number; height?: number}
}

// Keep bodies, asset maps and CMS media metadata off the client list boundary.
export function articleCardData(article: CardFields & Pick<SiteArticle, 'hero'>): ArticleCardData {
  const {id, sourceId, title, topic, publishedAt, hero} = article
  const image = hero && typeof hero === 'object' && hero.url &&
    (!hero.mimeType || hero.mimeType.startsWith('image/')) ? hero : undefined
  const dimensions = image && image.width && image.width > 0 && image.height && image.height > 0
    ? {width: image.width, height: image.height} : {}
  return {id, sourceId, title, topic, publishedAt,
    ...(image ? {hero: {url: image.url!, ...dimensions}} : {})}
}
