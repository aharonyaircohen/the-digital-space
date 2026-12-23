import {publicLinkProps} from './link-policy.ts'
import {validPublicImage} from './validation.ts'
import {publishedSocialAfterChange} from './social-publish.ts'
import {protectContent, publicMedia} from '../cms/lifecycle.ts'
import type {CollectionConfig, Payload} from 'payload'
import {siteAdmin, publishedSiteRead} from './collections.ts'
import {mediaDirectory} from '../staging/environment.ts'
import sanitize from 'sanitize-html'
import {responsiveArticleTables} from './article-tables.ts'

export const articleTopics = ['מים', 'תודעה', 'תזונה', 'בריאות'] as const
export function validArticleSourceId(value: unknown) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 9_999_999_999
}
export const SiteArticleMedia: CollectionConfig = {
  slug: 'site-article-media', labels: {singular:"Article media file", plural:"Article media files"}, admin: {useAsTitle: 'sourceKey'},
  access: {read: args => siteAdmin(args) ? true : publicMedia, create: siteAdmin, update: siteAdmin, delete: () => false},
  upload: {staticDir: mediaDirectory() + '/articles', mimeTypes: ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf'],
    modifyResponseHeaders: ({headers}) => {headers.set('X-Content-Type-Options', 'nosniff'); headers.set('Cache-Control', 'no-store'); return headers}},
  fields: [{name: 'sourceKey', label: "Source key", type: 'text', unique: true, required: true},
    {name: 'sourceHash', label: "Source hash", type: 'text', admin: {readOnly: true}}],
}
export const SiteArticles: CollectionConfig = {
  slug: 'site-articles', labels: {singular:"Site article", plural:"Site articles"}, admin: {useAsTitle: 'title', defaultColumns: ['title', 'topic', 'publishedAt', '_status']},
  // This CMS uses REST/Local API. Keep source-language category values intact;
  // GraphQL enum identifiers cannot represent Hebrew and must not break other APIs.
  graphQL: false,
  hooks: {afterChange:[({doc,req})=>publishedSocialAfterChange('article',doc,req)]},
  versions: {drafts: true, maxPerDoc: 30},
  access: {read: publishedSiteRead, create: siteAdmin, update: siteAdmin, readVersions: siteAdmin, delete: () => false},
  fields: [
    {name: 'sourceId', label: "Source ID", type: 'number', required: true, unique: true, min: 1, max: 9_999_999_999,
      validate: (value: unknown) => validArticleSourceId(value) ? true : 'Use a positive integer of at most ten digits.',
      hooks: {beforeChange: [({value, originalDoc}) => {
        // Save draft skips validation; permanent routing must hold there too.
        if (!validArticleSourceId(value)) throw new Error('Invalid permanent article identity')
        if (originalDoc?.sourceId && originalDoc.sourceId !== value) throw new Error('Permanent article identity cannot change')
        return value
      }]}},
    {name: 'title', label: "Title", type: 'text', required: true},
    {name: 'topic', label: "Topic", type: 'select', required: true, options: articleTopics.map((value, index) => ({value, label: ['Water', 'Consciousness', 'Nutrition', 'Health'][index]}))},
    {name: 'publishedAt', label: "Published at", type: 'date', required: true},
    {name: 'body', label: "Body", type: 'textarea', required: true},
    {name: 'hero', label: "Hero image", type: 'upload', relationTo: 'site-article-media',filterOptions:{mimeType:{contains:'image/'}}},
    {name: 'assets', label: "Assets", type: 'json', admin: {readOnly: true}},
    {name: 'seo', label: "SEO", type: 'group', fields: [{name: 'title', label: "Title", type: 'text'}, {name: 'description', label: "Description", type: 'textarea'}, {name:'image', label: "Image",type:'text',validate:validPublicImage}]},
  ],
}
// The original HTML is stored byte-for-byte. Rendering removes executable markup
// and source styling, while preserving all article text and safe structure.
export function articleHTML(body: string, assets: Record<string, string> = {}) {
  // Imported documents have their own heading ranks. Rebase the first rank to
  // h2 under the page title and clamp later jumps without changing any text.
  const ranks = [...body.matchAll(/<h([1-6])\b/gi)].map(match => Number(match[1]))
  const baseRank = Math.min(...ranks)
  let previousRank = 1
  const heading = (tagName: string, attribs: Record<string, string>) => {
    const rank = Math.min(6, previousRank + 1, Math.max(2, Number(tagName.slice(1)) - baseRank + 2))
    previousRank = rank
    return {tagName: `h${rank}`, attribs}
  }
  const html = sanitize(body, {
    allowedTags: [...sanitize.defaults.allowedTags, 'img', 'figure', 'figcaption', 'section', 'h1', 'h2'],
    allowedAttributes: {a: ['href', 'title', 'target', 'rel'], img: ['src', 'alt', 'width', 'height'], '*': ['dir', 'lang'],
      td: ['colspan', 'rowspan'], th: ['colspan', 'rowspan', 'scope'], ol: ['start']},
    allowedSchemes: ['https', 'http', 'mailto'], allowedSchemesByTag: {a: ['https', 'http', 'mailto', 'tel']}, allowProtocolRelative: false,
    transformTags: {
      h1: heading, h2: heading, h3: heading, h4: heading, h5: heading, h6: heading,
      img: (tagName, attribs) => ({tagName, attribs: {...attribs, src: assets[attribs.src] || attribs.src, alt: attribs.alt || ''}}),
      a: (tagName, attribs) => {
        const href = assets[attribs.href] || attribs.href
        const policy = publicLinkProps(href, attribs.rel)
        const safe = {...attribs}
        delete safe.target
        delete safe.rel
        return {tagName, attribs: {...safe, href, ...(policy.target ? {target: policy.target} : {}), ...(policy.rel ? {rel: policy.rel} : {})}}
      },
    },
  })
  // Wrap only sanitized table tags; source bytes and all text stay untouched.
  // The article heading labels each keyboard-scrollable region without new copy.
  return responsiveArticleTables(html).replace(/<table\b/g, '<div class="article-table-scroll" role="region" aria-labelledby="article-title" tabindex="0"><table')
    .replace(/<\/table>/g, '</table></div>')
}
export function articleDescription(body: string) {
  return sanitize(body, {allowedTags: [], allowedAttributes: {}}).replace(/\s+/g, ' ').trim().slice(0, 180)
}
// Store stable media identities in the immutable import map. Replacement uploads
// can change their URL; resolve current URLs without rewriting article content.
export async function resolveArticleAssets(payload: Pick<Payload, 'find'>, value: unknown): Promise<Record<string, string>> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const entries = Object.entries(value)
  const ids = [...new Set(entries.map(([, id]) => id).filter((id): id is number => typeof id === 'number' && Number.isInteger(id) && id > 0))]
  if (!ids.length) return {}
  const media = await payload.find({collection: 'site-article-media', overrideAccess: false, depth: 0,
    pagination: false, where: {id: {in: ids}}})
  const urls = new Map(media.docs.flatMap(m => m.url ? [[m.id, m.url] as const] : []))
  return Object.fromEntries(entries.flatMap(([key, id]) => urls.has(id) ? [[key, urls.get(id)!]] : []))
}
export async function readArticles(payload: Pick<Payload, 'find'>, topic?: string, limit?: number) {
  return (await payload.find({collection: 'site-articles', overrideAccess: false, draft: false, depth: 1,
    ...(limit ? {limit} : {pagination: false}), sort: ['-publishedAt', '-sourceId'], ...(topic ? {where: {topic: {equals: topic}}} : {})})).docs
}

for (const collection of [SiteArticles, SiteArticleMedia]) protectContent(collection)
