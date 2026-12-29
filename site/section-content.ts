import type {SitePage} from '../payload-types.ts'
type Section = SitePage['sections'][number]
export function hasSectionActions(section: Section): boolean {
  return Boolean(section.primaryHref && section.primaryLabel || section.secondaryHref && section.secondaryLabel)
}
export function hasRichTextAside(section: Section): boolean {
  return Boolean(section.imageAlt || section.note || hasSectionActions(section))
}
