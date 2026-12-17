import type {SitePage} from '../payload-types.ts'

export const courseOpeningRequest = 'course_opening'
export const courseOpeningSource = 'site_course_opening'

// The current published hero names the focused request. Do not copy CMS text
// into a second seed, and fail back to the existing form if the label is absent.
export function waterRequestLabel(path: string, sections: SitePage['sections'], section: SitePage['sections'][number]) {
  if (path !== '/water' || section.type !== 'cta' || !section.signup?.enabled || section.signup.topic !== 'water' || !section.anchor) return null
  return sections.find(s => s.type === 'hero' && s.primaryHref === '#' + section.anchor)?.primaryLabel || null
}
