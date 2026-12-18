import type {Payload} from 'payload'
import type {SiteArticle} from '../payload-types'
import {articleTopics, readArticles} from './articles.ts'

// Fetch one more than we show so the current article can be removed without
// ever dropping below the two-card cap when it ranks inside the first page.
export const RELATED_FETCH_LIMIT = 3
export const RELATED_SHOWN = 2

type CurrentArticle = Pick<SiteArticle, 'id' | 'sourceId' | 'topic'>

export async function loadRelatedArticles(payload: Pick<Payload, 'find'>, current: CurrentArticle): Promise<SiteArticle[]> {
  if (!current || !current.topic || !articleTopics.includes(current.topic as typeof articleTopics[number])) return []
  const found = await readArticles(payload, current.topic, RELATED_FETCH_LIMIT)
  return found
    .filter(a => a.id !== current.id && a.sourceId !== current.sourceId)
    .slice(0, RELATED_SHOWN)
}
