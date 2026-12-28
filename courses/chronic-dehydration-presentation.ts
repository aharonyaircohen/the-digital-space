import {chronicDehydrationOpenEnabled, chronicDehydrationSlug} from './chronic-dehydration-policy.ts'
import {chronicDehydrationCopy} from '../site/chronic-dehydration-draft-copy.ts'

/** Display projections only: persisted titles, body headings and URLs stay intact. */
export function chronicLessonTitle(title: string, slug: string) {
  return slug === chronicDehydrationSlug && chronicDehydrationOpenEnabled()
    ? title.replace(/\s*\| התייבשות כרונית #\d+$/, '') : title
}
export function chronicResourceLabels(slug: string): Readonly<Record<string, string>> | undefined {
  return slug === chronicDehydrationSlug && chronicDehydrationOpenEnabled() ? chronicDehydrationCopy.resources : undefined
}
export function chronicReferralVisible(slug: string, lessonId: number, lastLessonId: number | undefined, available: boolean) {
  return chronicDehydrationOpenEnabled() && slug === chronicDehydrationSlug && lessonId === lastLessonId && available
}
