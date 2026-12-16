import type {CollectionConfig, Payload} from 'payload'
import {siteAdmin, publishedSiteRead} from './collections.ts'
import {mediaDirectory} from '../staging/environment.ts'
import sanitize from 'sanitize-html'

export const articleTopics = ['מים', 'תודעה', 'תזונה', 'בריאות'] as const
export function validArticleSourceId(value: unknown) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 9_999_999_999
}
export const SiteArticleMedia: CollectionConfig = {
  slug: 'site-article-media', admin: {useAsTitle: 'sourceKey'},
  access: {read: () => true, create: siteAdmin, update: siteAdmin, delete: () => false},
  // An edited upload becomes editor-owned, including replacement file bytes.
  // Never recover it from the immutable seed after an ephemeral-disk restart.
  hooks: {beforeChange: [({data, operation}) => operation === 'update' ? {...data, sourceHash: null} : data]},
  upload: {staticDir: mediaDirectory() + '/articles', mimeTypes: ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf'],
    modifyResponseHeaders: ({headers}) => {headers.set('X-Content-Type-Options', 'nosniff'); return headers}},
  fields: [{name: 'sourceKey', type: 'text', unique: true, required: true},
    {name: 'sourceHash', type: 'text', admin: {readOnly: true}}],
}
export const SiteArticles: CollectionConfig = {
  slug: 'site-articles', admin: {useAsTitle: 'title', defaultColumns: ['title', 'topic', 'publishedAt', '_status']},
  versions: {drafts: true, maxPerDoc: 30},
  access: {read: publishedSiteRead, create: siteAdmin, update: siteAdmin, readVersions: siteAdmin, delete: () => false},
  fields: [
    {name: 'sourceId', type: 'number', required: true, unique: true, min: 1, max: 9_999_999_999,
      validate: (value: unknown) => validArticleSourceId(value) ? true : 'Use a positive integer of at most ten digits.',
      hooks: {beforeChange: [({value, originalDoc}) => {
        // Save draft skips validation; permanent routing must hold there too.
        if (!validArticleSourceId(value)) throw new Error('Invalid permanent article identity')
        if (originalDoc?.sourceId && originalDoc.sourceId !== value) throw new Error('Permanent article identity cannot change')
        return value
      }]}},
    {name: 'title', type: 'text', required: true},
    {name: 'topic', type: 'select', required: true, options: [...articleTopics]},
    {name: 'publishedAt', type: 'date', required: true},
    {name: 'body', type: 'textarea', required: true},
    {name: 'hero', type: 'upload', relationTo: 'site-article-media'},
    {name: 'assets', type: 'json', admin: {readOnly: true}},
    {name: 'seo', type: 'group', fields: [{name: 'title', type: 'text'}, {name: 'description', type: 'textarea'}]},
  ],
}
// The original HTML is stored byte-for-byte. Rendering removes executable markup
// and source styling, while preserving all article text and safe structure.
export function articleHTML(body: string, assets: Record<string, string> = {}) {
  return sanitize(body, {
    allowedTags: [...sanitize.defaults.allowedTags, 'img', 'figure', 'figcaption', 'section', 'h1', 'h2'],
    allowedAttributes: {a: ['href', 'title'], img: ['src', 'alt', 'width', 'height'], '*': ['dir', 'lang'],
      td: ['colspan', 'rowspan'], th: ['colspan', 'rowspan', 'scope'], ol: ['start']},
    allowedSchemes: ['https', 'http', 'mailto'], allowProtocolRelative: false,
    transformTags: {
      img: (tagName, attribs) => ({tagName, attribs: {...attribs, src: assets[attribs.src] || attribs.src, alt: attribs.alt || ''}}),
      a: (tagName, attribs) => ({tagName, attribs: {...attribs, href: assets[attribs.href] || attribs.href}}),
    },
  })
}
export function articleDescription(body: string) {
  return sanitize(body, {allowedTags: [], allowedAttributes: {}}).replace(/\s+/g, ' ').trim().slice(0, 180)
}
export async function readArticles(payload: Pick<Payload, 'find'>, topic?: string) {
  return (await payload.find({collection: 'site-articles', overrideAccess: false, draft: false, depth: 1,
    pagination: false, sort: '-publishedAt', ...(topic ? {where: {topic: {equals: topic}}} : {})})).docs
}
