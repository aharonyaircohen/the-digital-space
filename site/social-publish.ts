import {contentIsVisible,siteSystemContent,systemViewer} from '../content/visibility.ts'
import {metadataForContent, metadataForPage} from './seo.ts'
import {publicSystemContent} from '../content/public-system-content.ts'
import type {SitePage} from '../payload-types'

type Document = Record<string, unknown>
// Payload Save draft may skip validation. Enforce normalization in beforeChange
// for published updates as well; do not make editorial or network changes here.
export function validatePublishedSocial(kind: 'page' | 'system' | 'article', data: Document, original: Document = {}) {
  const doc = {...original, ...data}
  if (!contentIsVisible(siteSystemContent,doc,new Date(),systemViewer)) return data
  if (kind === 'page') metadataForPage(doc as unknown as SitePage, String(doc.path))
  else if (kind === 'system') {
    const system = publicSystemContent(String(doc.slug), doc as unknown as Parameters<typeof publicSystemContent>[1])
    metadataForContent({path:'/systems/' + doc.slug,title:system.title,seo:system.seo,description:system.description,
      publicBody:system.article,image:system.image ? {url:system.image} : undefined})
  } else {
    const hero = doc.hero && typeof doc.hero === 'object' ? doc.hero as {url?: string} : undefined
    metadataForContent({path:'/articles/' + doc.sourceId,title:doc.title as string,seo:doc.seo as {title?:string;description?:string;image?:string},
      publicBody:doc.body,image:hero?.url ? {url:hero.url} : undefined,type:'article'})
  }
  return data
}
