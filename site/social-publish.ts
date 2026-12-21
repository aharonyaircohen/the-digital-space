import type {Payload} from 'payload'
import {publishedArticleHero,publishedImageReference} from './social-assets.ts'
import {contentIsVisible,siteSystemContent,systemViewer} from '../content/visibility.ts'
import {metadataForContent, metadataForPage} from './seo.ts'
import {publicSystemContent} from '../content/public-system-content.ts'
import type {SitePage} from '../payload-types'

type Document = Record<string, unknown>
function mergedDocument(data:Document,original:Document):Document {
  const doc={...original,...data}
  if(data.seo && typeof data.seo==='object')doc.seo={...(original.seo as object ?? {}),...data.seo}
  return doc
}
// Payload Save draft may skip validation. Enforce normalization in beforeChange
// for published updates as well; do not make editorial or network changes here.
export function validatePublishedSocial(kind: 'page' | 'system' | 'article', data: Document, original: Document = {}) {
  const doc = mergedDocument(data,original)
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

// Resolve upload identities using anonymous media access, then verify owned bytes.
// This asynchronous publication boundary shares the pure builder with rendering.
export async function validatePublishedSocialAssets(kind:'page'|'system'|'article',data:Document,original:Document={},payload:Payload) {
  const doc=mergedDocument(data,original)
  if(!contentIsVisible(siteSystemContent,doc,new Date(),systemViewer))return data
  let projected=doc
  if(kind==='system')projected=publicSystemContent(String(doc.slug),doc as unknown as Parameters<typeof publicSystemContent>[1])
  if(kind==='article' && doc.hero) {
    const url=await publishedArticleHero(doc.hero,payload)
    projected={...doc,hero:{url}}
  }
  validatePublishedSocial(kind,projected)
  const seo=projected.seo as {image?:string}|undefined
  const hero=projected.hero as {url?:string}|undefined
  const firstSection=(projected.sections as {image?:string;type?:string}[]|undefined)?.find(s=>s.type==='hero')
    ?? (projected.sections as {image?:string}[]|undefined)?.[0]
  const reference=seo?.image || (kind==='article'?hero?.url:kind==='page'?firstSection?.image:projected.image as string|undefined)
  if(reference && !(kind==='article' && doc.hero && reference===hero?.url))await publishedImageReference(reference,payload)
  return data
}
