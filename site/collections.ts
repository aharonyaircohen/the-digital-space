import {validatePublishedSocialAssets} from './social-publish.ts'
import {hasForbiddenSystemCopy} from './manual-copy.ts'
import {enabledAdmin} from '../cms/admin.ts'
import {protectContent, publishedContent} from '../cms/lifecycle.ts'
import {APIError, type Access, type CollectionConfig, type Field, type TextField, type TextareaField} from 'payload'
import {decodeJourneyCopy, validJourneyCopy} from './journey.ts'
import {validManualArticle} from '../content/manual-system.ts'
import {hasForbiddenCopy, sectionTypes, validPagePath, validPublicImage, validSiteLink} from './validation.ts'

export const siteAdmin: Access = ({req}) => enabledAdmin(req)
export const publishedSiteRead: Access = args => siteAdmin(args) ? true : publishedContent
const access = {read: publishedSiteRead, create: siteAdmin, update: siteAdmin, delete: () => false, readVersions: siteAdmin}
const text = (name: string, required = false): Field => ({name, type: 'text', required})
const link = (name: string): TextField => ({name, type: 'text', validate: validSiteLink})
const image: Field = {name: 'image', type: 'text', validate: validPublicImage}
const seo: Field = {name: 'seo', type: 'group', fields: [text('title'), {name: 'description', type: 'textarea'}, {...image, name: 'image'}]}
const copyHook: NonNullable<CollectionConfig['hooks']> = {
  beforeValidate: [({data}) => {
    if (hasForbiddenCopy(data)) throw new APIError('Content contains a restricted expression.', 400)
    return data
  }],
}

export const SitePages: CollectionConfig = {
  slug: 'site-pages', labels: {singular: 'עמוד אתר', plural: 'עמודי האתר'},
  admin: {useAsTitle: 'title', defaultColumns: ['title', 'path', '_status', 'updatedAt']},
  versions: {drafts: true, maxPerDoc: 30}, access, hooks: {...copyHook, beforeChange: [({data, originalDoc,req}) => {
    if (originalDoc?.path && data.path && data.path !== originalDoc.path) throw new APIError('Permanent paths cannot be changed; add an explicit redirect first.', 400)
    return validatePublishedSocialAssets('page', data, originalDoc,req.payload)
  }]},
  fields: [
    text('title', true), {name: 'path', type: 'text', required: true, unique: true, validate: validPagePath}, seo,
    {name: 'sections', type: 'array', required: true, minRows: 1, maxRows: 30, fields: [
      {name: 'type', type: 'select', required: true, options: [...sectionTypes]},
      text('anchor'), text('eyebrow'), text('title', true), {name: 'body', type: 'textarea'},
      image, text('imageAlt'), text('imageCredit'),
      text('primaryLabel'), link('primaryHref'), text('secondaryLabel'), link('secondaryHref'),
      text('note'),
      {name: 'entries', type: 'array', maxRows: 24, fields: [
        text('title', true), {name: 'body', type: 'textarea'}, link('href'), text('linkLabel'), image,
        text('imageAlt'), text('imageCredit'), text('icon'),
        {name: 'before', type: 'number', min: 0, max: 10}, {name: 'after', type: 'number', min: 0, max: 10},
      ]},
      {name: 'signup', type: 'group', fields: [
        {name: 'enabled', type: 'checkbox', defaultValue: false},
        {name: 'topic', type: 'select', options: ['space', 'water']},
        text('nameLabel'), text('emailLabel'), text('consentLabel'), text('submitLabel'),
        text('successMessage'), text('errorMessage'),
      ]},
    ]},
  ],
}

export const SiteMenus: CollectionConfig = {
  slug: 'site-menus', labels: {singular: 'תפריט אתר', plural: 'תפריטי האתר'},
  admin: {useAsTitle: 'title'}, versions: {drafts: true, maxPerDoc: 30}, access, hooks: copyHook,
  fields: [text('title', true), {name: 'key', type: 'text', required: true, unique: true},
    {name: 'links', type: 'array', minRows: 1, required: true, fields: [text('label', true), {...link('href'), required: true}]},
    text('footerTitle'), {name: 'footerText', type: 'textarea'}, text('copyright'),
  ],
}

export const SiteSystems: CollectionConfig = {
  slug: 'site-systems', labels: {singular: 'מערכת', plural: 'מערכות האתר'},
  admin: {useAsTitle: 'title'}, versions: {drafts: true, maxPerDoc: 30}, access,
  hooks: {beforeValidate: [({data, originalDoc}) => {
    if (hasForbiddenSystemCopy(data, originalDoc?.slug)) throw new APIError('Content contains a restricted expression.', 400)
    return data
  }], beforeChange:[({data,originalDoc,req}) => validatePublishedSocialAssets('system',data,originalDoc,req.payload)]},
  fields: [text('title', true), {name: 'slug', type: 'text', required: true, unique: true,
    validate: (value: unknown) => typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) ? true : 'Use a Latin slug.'},
    {name: 'description', type: 'textarea'}, {name: 'article', type: 'textarea', validate: validManualArticle}, image, text('imageAlt'), link('href'), seo,
  ],
}

// Existing Courses owns identity, access and publication. These optional fields
// expose only an explicitly selected catalog projection, never lesson content.
const catalogText = (name: string): TextField => ({name, type: 'text', validate: (value: unknown) =>
  hasForbiddenCopy(value) ? 'Content contains a restricted expression.' : true})
export const catalogFields: Field[] = [{name: 'catalog', type: 'group', fields: [
  // Catalog publication is explicit and independent of lesson/course release.
  {name: 'display', type: 'select', defaultValue: 'hidden', options: ['hidden', 'open', 'comingSoon']},
  {name: 'listed', type: 'checkbox', admin: {hidden: true}},
  {name: 'status', type: 'select', options: ['open', 'upcoming', 'closed']},
  catalogText('title'), {name: 'description', type: 'textarea', validate: catalogText('description').validate as TextareaField['validate']}, image, catalogText('imageAlt'), link('href'),
  catalogText('formatLabel'), catalogText('statusLabel'), catalogText('buttonLabel'), catalogText('imageCredit'),
]}]

// Dedicated legacy layout; only its text is editable. No editor HTML or routing
// configuration is interpreted by the renderer.
export const SiteJourneys: CollectionConfig = {
  slug: 'site-journeys', admin: {useAsTitle: 'slug'},
  versions: {drafts: true, maxPerDoc: 30}, access,
  fields: [
    {name: 'slug', type: 'select', required: true, unique: true, options: ['masa-banishima']},
    {name: 'copy', type: 'json', required: true, validate: validJourneyCopy,
      // beforeChange also runs for Save draft, which skips validation hooks.
      hooks: {beforeChange: [({value}) => decodeJourneyCopy(value)]}},
  ],
}

for (const collection of [SitePages, SiteMenus, SiteSystems, SiteJourneys]) protectContent(collection)
