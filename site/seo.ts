import {plainEmphasisText, legacyOpen, legacyClose} from '../shared/emphasis.ts'
import type {Metadata} from 'next'
import type {SitePage} from '../payload-types'
import sanitize from 'sanitize-html'
import {safePublicImage} from './social-image.ts'
import {appEnvironment, stagingServerURL} from '../staging/environment.ts'

export type PublicSocialContent = {
  path: string; title: string
  seo?: {title?: string | null; description?: string | null; image?: string | null} | null
  description?: string | null; lead?: string | null; publicBody?: unknown
  image?: {url: string; alt?: string; width?: number; height?: number} | null
  type?: 'website' | 'article'; publishedTime?: string
  robots?: {index: boolean; follow: boolean}
}
export const brandSocialImage = {url: '/images/social/brand-default.jpg', width: 1200, height: 630, alt: 'המרחב הדיגיטלי'}
export function siteOrigin(): string {
  const raw = appEnvironment() === 'staging' ? stagingServerURL()
    : process.env.SERVER_URL ?? process.env.NEXT_PUBLIC_SERVER_URL ?? 'https://gameofcreation.tech'
  try {
    const url = new URL(raw)
    const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    if (url.username || url.password || url.href !== url.origin + '/' || (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))) throw new Error()
    return url.origin
  } catch { throw new Error('Social metadata requires a valid HTTPS origin (HTTP loopback fixtures only).') }
}
export function publicMetadataDefaults(): Metadata {
  return {metadataBase: new URL(siteOrigin()), robots: {index: false, follow: false}}
}
export function publicRobots() {
  const index = process.env.APP_ENV === 'production'
  return {index, follow: index}
}
const entities: Record<string, string> = {amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ',ndash:'-',mdash:'-',laquo:legacyOpen,raquo:legacyClose}
export function socialText(value: unknown): string {
  if (typeof value !== 'string') {
    if (!value || typeof value !== 'object') return ''
    const node = value as {root?: unknown; children?: unknown[]; text?: string}
    return socialText(node.text ?? node.root ?? node.children?.map(socialText).join(' ') ?? '')
  }
  const clean = sanitize(value.replace(/<\/(?:p|div|h[1-6]|li|section|blockquote)>/gi, ' '), {allowedTags: [], allowedAttributes: {}, nonTextTags: ['script','style','textarea','noscript']})
    .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, entity: string) => {
      if (!entity.startsWith('#')) return entities[entity.toLowerCase()] ?? whole
      const n = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2),16) : Number(entity.slice(1))
      return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : ''
    }).replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^[\s#>*-]+/gm, '').replace(/[`*_]/g, '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/gu, ' ').trim()
  return plainEmphasisText(clean)
}
export function socialBodyText(value: unknown): string {
  if (typeof value !== 'string') return socialText(value)
  if (/<[a-z][\s>]/i.test(value)) {
    const clean = sanitize(value, {allowedTags:['p'],allowedAttributes:{},nonTextTags:['script','style','nav','header','footer','figcaption','textarea','noscript']})
    const paragraph = [...clean.matchAll(/<p>([\s\S]*?)<\/p>/gi)].map(match => socialText(match[1])).find(Boolean)
    return paragraph || socialText(clean)
  }
  return value.split(/\n\s*\n/).map(part => part.trim()).filter(part => part && !/^(?:#|!\[|[-*] |\d+\. )/.test(part)).map(socialText).find(Boolean) || ''
}
function descriptionText(value: string): string {
  const segments = Array.from(new Intl.Segmenter('he', {granularity:'grapheme'}).segment(value), part => part.segment)
  if (segments.length <= 200) return value
  const head = segments.slice(0,200).join('')
  const boundary = Math.max(head.lastIndexOf('. '), head.lastIndexOf(' '))
  return (boundary >= 120 ? head.slice(0,boundary) : head).trim()
}
export function canonicalURL(path: string): string {
  if (!path.startsWith('/') || path.startsWith('//') || /[\\\u0000-\u0020\u007f]/.test(path) || /%(?:2e|2f|5c|00)/i.test(path)
    || path.split(/[?#]/)[0].split('/').some(part => part === '.' || part === '..')) throw new Error('Invalid public canonical path')
  // No query key currently identifies public content. All tokens, search/filter,
  // tracking and status parameters canonicalize to the registered pathname.
  const url = new URL(path.split(/[?#]/)[0], siteOrigin())
  return url.href
}
export function metadataForContent(content: PublicSocialContent): Metadata {
  const title = socialText(content.seo?.title) || socialText(content.title)
  if (!title) throw new Error('Public metadata needs a nonblank content title')
  const description = descriptionText([content.seo?.description,content.description,content.lead,socialBodyText(content.publicBody),title].map(socialText).find(Boolean)!)
  const configuredImage = content.seo?.image?.trim() || content.image?.url?.trim()
  const selected = configuredImage || brandSocialImage.url
  const origin = siteOrigin()
  if (!safePublicImage(selected, origin)) throw new Error('Invalid configured public social image')
  const imageURL = new URL(selected, origin).href
  const source = selected === content.image?.url ? content.image : selected === brandSocialImage.url ? brandSocialImage : undefined
  const image = {url: imageURL, ...(source?.alt ? {alt: socialText(source.alt)} : {}),
    ...(source?.width && source?.height ? {width:source.width,height:source.height} : {})}
  const url = canonicalURL(content.path)
  const type = content.type ?? 'website'
  const publishedTime = content.publishedTime && Number.isFinite(Date.parse(content.publishedTime)) ? new Date(content.publishedTime).toISOString() : undefined
  return {title:{absolute:title}, description, alternates:{canonical:url}, robots:content.robots ?? publicRobots(),
    openGraph:{title,description,url,type,locale:'he_IL',siteName:'המרחב הדיגיטלי',images:[image],...(type === 'article' && publishedTime ? {publishedTime} : {})},
    twitter:{card:'summary_large_image',title,description,images:[{url:imageURL,...(image.alt ? {alt:image.alt} : {})}]}}
}
export function metadataForPage(page: Pick<SitePage,'title' | 'seo'> & Partial<Pick<SitePage,'sections'>>, path: string): Metadata {
  const hero = page.sections?.find(section => section.type === 'hero') ?? page.sections?.[0]
  return metadataForContent({path,title:page.title,seo:page.seo,lead:hero?.body,image:hero?.image ? {url:hero.image,alt:hero.imageAlt ?? undefined} : undefined})
}
export async function pageMetadata(path: string): Promise<Metadata> {
  const {loadSitePage} = await import('./data')
  const page = await loadSitePage(path)
  return page ? metadataForPage(page,path) : metadataForContent({path,title:'המרחב הדיגיטלי',robots:{index:false,follow:false}})
}
function attribute(value: unknown): string {
  return String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]!))
}
// Route handlers do not use Next's Metadata API; use the same normalized result
// with one attribute-escaping serializer. Input is generic public copy only.
export function socialMetadataHTML(content: PublicSocialContent): string {
  const metadata = metadataForContent(content)
  const og = metadata.openGraph as {title:string;description:string;url:string;type:string;locale:string;images:{url:string}[]}
  const pairs = {'og:title':og.title,'og:description':og.description,'og:image':og.images[0].url,'og:url':og.url,'og:type':og.type,'og:locale':og.locale,
    'twitter:card':'summary_large_image','twitter:title':og.title,'twitter:description':og.description,'twitter:image':og.images[0].url}
  return `<meta name="description" content="${attribute(og.description)}"><link rel="canonical" href="${attribute(og.url)}">` + Object.entries(pairs).map(([name,value]) => `<meta ${name.startsWith('og:') ? 'property' : 'name'}="${name}" content="${attribute(value)}">`).join('')
}
