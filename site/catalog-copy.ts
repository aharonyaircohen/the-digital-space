import {chronicDehydrationEntry} from '../courses/chronic-dehydration-policy.ts'
import {homeCopy} from './home-about-copy.ts'
import {approvedPublicCopy} from './approved-public-copy.ts'

/** Match the editorial destination before offering policy changes the public CTA. */
export function approvedCatalogDescription(href: string, surface: 'home' | 'courses' = 'courses'): string | null {
  const path = href.split(/[?#]/)[0]
  const copy = surface === 'home' ? homeCopy.catalog : approvedPublicCopy.courses
  return path === '/courses/masa-banishima' ? copy.breath : (path === '/water' || path === chronicDehydrationEntry) ? copy.water : null
}
