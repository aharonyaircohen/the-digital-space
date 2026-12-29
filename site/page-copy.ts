import {manualDemoPhoto} from '../content/manual-system-media.ts'
import {normalizePublicString} from './public-text.ts'
import type {SitePage} from '../payload-types.ts'
import {approvedHomePage, courseOverviewPath, homeContentPath} from './home.ts'
import {approvedPublicCopy as copy} from './approved-public-copy.ts'
import {chronicDehydrationEntry} from '../courses/chronic-dehydration-policy.ts'

type PublicPage = Pick<SitePage, 'sections' | 'seo'>

// Normalize display fields only: CMS identities, links and media stay untouched.
const publicTextFields = new Set([
  'title', 'body', 'eyebrow', 'note', 'primaryLabel', 'secondaryLabel',
  'statusLabel', 'formatLabel', 'linkLabel', 'imageAlt', 'imageCredit', 'nameLabel', 'emailLabel',
  'consentLabel', 'submitLabel', 'successMessage', 'errorMessage',
])
export function normalizePublicText<T>(value: T): T {
  if (Array.isArray(value)) return value.map(normalizePublicText) as T
  if (value && typeof value === 'object') return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key,
      publicTextFields.has(key) && typeof item === 'string'
        ? normalizePublicString(item) :
        key === 'entries' || key === 'signup' ? normalizePublicText(item) : item]),
  ) as T
  return value
}
function normalizeSections<T extends PublicPage>(page: T): T {
  return {...page, sections: page.sections.map(normalizePublicText)}
}

/** Read-only public copy projection. Published CMS rows and drafts stay intact. */
export function approvedSitePage<T extends PublicPage>(path: string, page: T): T {
  if (path === '/' || path === homeContentPath) return normalizeSections(approvedHomePage(page))
  if (!['/water', '/systems', '/courses', '/about', '/courses/masa-banishima', courseOverviewPath].includes(path)) return page
  return normalizeSections({...page,
    seo: path === '/water' ? {...page.seo, description: copy.water.body}
      : path === '/systems' ? {...page.seo, description: copy.systems.body}
      : path === '/courses' ? {...page.seo, description: copy.courses.body} : page.seo,
    sections: page.sections
      .filter(section => path !== '/systems' || section.anchor !== 'explore')
      .map(section => {
      if (path === '/water') {
        // Legacy notify form and "בהכנה" badge are removed on read, without
        // mutating published CMS rows or drafts.
        if (section.anchor === 'water-updates' || section.type === 'cta') return null
        if (section.type === 'hero') return {...section, eyebrow: null, title: copy.water.title, body: copy.water.body,
          primaryLabel: 'לצפייה בסדרה', primaryHref: chronicDehydrationEntry}
        if (section.anchor === 'water-story') return {...section, eyebrow: null, title: copy.water.storyTitle, body: copy.water.storyBody,
          note: '**מים מרווים** · פרטים ומועד יפורסמו בהמשך'}
      }
      if (path === '/systems') {
        if (section.type === 'hero') return {...section, body: copy.systems.body}
        if (section.anchor === 'guides') return {...section,
          entries: section.entries?.map((entry, index) => ({...entry,
            ...(index === 0 ? {body: copy.systems.card} : {}),
            // Project approved media on read, including legacy persisted CMS URLs.
            ...(entry.href === '/systems/manual-ro-vortex' ? {image: manualDemoPhoto.src, imageAlt: manualDemoPhoto.alt, imageCredit: null} : {}),
          }))}
      }
      if (path === '/courses' && section.anchor === 'catalog') return {...section, eyebrow: null, body: copy.courses.body}
      if (path === courseOverviewPath && section.anchor === 'method') return {...section, eyebrow: null, title: copy.methodTitle}
      return section
    }).filter((section): section is NonNullable<typeof section> => section !== null),
  })
}
