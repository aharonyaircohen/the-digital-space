import {adminFieldLabel} from '../admin/field-label.ts'
import {publishedSocialAfterChange} from './social-publish.ts'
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
const text = (name: string, required = false): Field => ({name, label: adminFieldLabel(name), type: 'text', required})
const link = (name: string): TextField => ({name, label: adminFieldLabel(name), type: 'text', validate: validSiteLink})
const image: Field = {name: 'image', label: "Image", type: 'text', validate: validPublicImage}
const seo: Field = {name: 'seo', label: "SEO", type: 'group', fields: [text('title'), {name: 'description', label: "Description", type: 'textarea'}, {...image, name: 'image'}]}
const copyHook: NonNullable<CollectionConfig['hooks']> = {
  beforeValidate: [({data}) => {
    if (hasForbiddenCopy(data)) throw new APIError('Content contains a restricted expression.', 400)
    return data
  }],
}

export const SitePages: CollectionConfig = {
  slug: 'site-pages', labels: {singular: 'Site page', plural: 'Site pages'},
  admin: {useAsTitle: 'title', defaultColumns: ['title', 'path', '_status', 'updatedAt']},
  versions: {drafts: true, maxPerDoc: 30}, access, hooks: {...copyHook, beforeChange: [({data, originalDoc}) => {
    if (originalDoc?.path && data.path && data.path !== originalDoc.path) throw new APIError('Permanent paths cannot be changed; add an explicit redirect first.', 400)
    return data
  }],afterChange:[({doc,req})=>publishedSocialAfterChange('page',doc,req)]},
  fields: [
    text('title', true), {name: 'path', label: "Path", type: 'text', required: true, unique: true, validate: validPagePath}, seo,
    {name: 'sections', label: "Sections", type: 'array', required: true, minRows: 1, maxRows: 30, fields: [
      {name: 'type', label: "Type", type: 'select', required: true, options: [...sectionTypes]},
      text('anchor'), text('eyebrow'), text('title', true), {name: 'body', label: "Body", type: 'textarea'},
      image, text('imageAlt'), text('imageCredit'),
      text('primaryLabel'), link('primaryHref'), text('secondaryLabel'), link('secondaryHref'),
      text('note'),
      {name: 'entries', label: "Entries", type: 'array', maxRows: 24, fields: [
        text('title', true), {name: 'body', label: "Body", type: 'textarea'}, link('href'), text('linkLabel'), image,
        text('imageAlt'), text('imageCredit'), text('icon'),
        {name: 'before', label: "Before", type: 'number', min: 0, max: 10}, {name: 'after', label: "After", type: 'number', min: 0, max: 10},
      ]},
      {name: 'signup', label: "Signup", type: 'group', fields: [
        {name: 'enabled', label: "Enabled", type: 'checkbox', defaultValue: false},
        {name: 'topic', label: "Topic", type: 'select', options: [{value:'space',label:"Space"}, {value:'water',label:"Water"}]},
        text('nameLabel'), text('emailLabel'), text('consentLabel'), text('submitLabel'),
        text('successMessage'), text('errorMessage'),
      ]},
    ]},
  ],
}

export const SiteMenus: CollectionConfig = {
  slug: 'site-menus', labels: {singular: 'Site menu', plural: 'Site menus'},
  admin: {useAsTitle: 'title'}, versions: {drafts: true, maxPerDoc: 30}, access, hooks: copyHook,
  fields: [text('title', true), {name: 'key', label: "Key", type: 'text', required: true, unique: true},
    {name: 'links', label: "Links", type: 'array', minRows: 1, required: true, fields: [text('label', true), {...link('href'), required: true}]},
    text('footerTitle'), {name: 'footerText', label: "Footer text", type: 'textarea'}, text('copyright'),
  ],
}

export const SiteSystems: CollectionConfig = {
  slug: 'site-systems', labels: {singular: 'Site system', plural: 'Site systems'},
  admin: {useAsTitle: 'title'}, versions: {drafts: true, maxPerDoc: 30}, access,
  hooks: {beforeValidate: [({data, originalDoc}) => {
    if (hasForbiddenSystemCopy(data, originalDoc?.slug)) throw new APIError('Content contains a restricted expression.', 400)
    return data
  }], afterChange:[({doc,req})=>publishedSocialAfterChange('system',doc,req)]},
  fields: [text('title', true), {name: 'slug', label: "Slug", type: 'text', required: true, unique: true,
    validate: (value: unknown) => typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) ? true : 'Use a Latin slug.'},
    {name: 'description', label: "Description", type: 'textarea'}, {name: 'article', label: "Article", type: 'textarea', validate: validManualArticle}, image, text('imageAlt'), link('href'), seo,
  ],
}

// Existing Courses owns identity, access and publication. These optional fields
// expose only an explicitly selected catalog projection, never lesson content.
const catalogText = (name: string): TextField => ({name, label: adminFieldLabel(name), type: 'text', validate: (value: unknown) =>
  hasForbiddenCopy(value) ? 'Content contains a restricted expression.' : true})
export const catalogFields: Field[] = [{name: 'catalog', label: "Catalog", type: 'group', fields: [
  // Catalog publication is explicit and independent of lesson/course release.
  {name: 'display', label: "Display", type: 'select', defaultValue: 'hidden', options: [{value:'hidden',label:"Hidden"}, {value:'open',label:"Open"}, {value:'comingSoon',label:"Coming soon"}]},
  {name: 'listed', label: "Listed", type: 'checkbox', admin: {hidden: true}},
  {name: 'status', label: "Status", type: 'select', admin: {hidden: true}, options: [{value:'open',label:"Open"}, {value:'upcoming',label:"Upcoming"}, {value:'closed',label:"Closed"}]},
  catalogText('title'), {name: 'description', label: "Description", type: 'textarea', validate: catalogText('description').validate as TextareaField['validate']}, image, catalogText('imageAlt'), link('href'),
  catalogText('formatLabel'), catalogText('statusLabel'), catalogText('buttonLabel'), catalogText('imageCredit'),
]}]

// Dedicated legacy layout; only its text is editable. No editor HTML or routing
// configuration is interpreted by the renderer.
export const SiteJourneys: CollectionConfig = {
  slug: 'site-journeys', labels: {singular:"Site journey", plural:"Site journeys"}, admin: {useAsTitle: 'slug'},
  versions: {drafts: true, maxPerDoc: 30}, access,
  fields: [
    {name: 'slug', label: "Slug", type: 'select', required: true, unique: true, options: [{value:'masa-banishima',label:"Masa-banishima"}]},
    {name: 'copy', label: "Copy", type: 'json', required: true, validate: validJourneyCopy,
      // beforeChange also runs for Save draft, which skips validation hooks.
      hooks: {beforeChange: [({value}) => decodeJourneyCopy(value)]}},
  ],
}

for (const collection of [SitePages, SiteMenus, SiteSystems, SiteJourneys]) protectContent(collection)
