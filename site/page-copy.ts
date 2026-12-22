import type {SitePage} from '../payload-types.ts'
import {approvedHomePage, courseOverviewPath, homeContentPath} from './home.ts'
import {approvedPublicCopy as copy} from './approved-public-copy.ts'

type PublicPage = Pick<SitePage, 'sections' | 'seo'>

/** Read-only public copy projection. Published CMS rows and drafts stay intact. */
export function approvedSitePage<T extends PublicPage>(path: string, page: T): T {
  if (path === '/' || path === homeContentPath) return approvedHomePage(page)
  if (!['/water', '/systems', '/courses', courseOverviewPath].includes(path)) return page
  return {...page,
    seo: path === '/water' ? {...page.seo, description: copy.water.body}
      : path === '/systems' ? {...page.seo, description: copy.systems.body}
      : path === '/courses' ? {...page.seo, description: copy.courses.body} : page.seo,
    sections: page.sections.filter(section => path !== '/systems' || section.anchor !== 'explore').map(section => {
      if (path === '/water') {
        if (section.type === 'hero') return {...section, title: copy.water.title, body: copy.water.body}
        if (section.anchor === 'water-story') return {...section, eyebrow: null, title: copy.water.storyTitle, body: copy.water.storyBody}
        if (section.anchor === 'water-updates') return {...section, eyebrow: null, title: copy.water.updatesTitle}
      }
      if (path === '/systems') {
        if (section.type === 'hero') return {...section, body: copy.systems.body}
        if (section.anchor === 'guides') return {...section,
          entries: section.entries?.map((entry, index) => index === 0 ? {...entry, body: copy.systems.card} : entry)}
      }
      if (path === '/courses' && section.anchor === 'catalog') return {...section, eyebrow: null, body: copy.courses.body}
      if (path === courseOverviewPath && section.anchor === 'method') return {...section, eyebrow: null, title: copy.methodTitle}
      return section
    }),
  }
}
