import {safePublicImage} from './social-image.ts'
// Public content is plain text. React escapes it; never render editor HTML.
export const sectionTypes = ['hero', 'cards', 'steps', 'stats', 'faq', 'cta', 'richText'] as const
export const forbiddenWords = ['הרפיה', 'צריך', 'מבחינתי', 'לפי מה שמצאתי']
const reserved = /^(?:\/+(?:admin|api|auth|login|learn|account|purchase|emails|surveys|site|healthz|robots\.txt|sitemap\.xml|_next))(?:\/|$)/

export function validPagePath(value: unknown): true | string {
  return typeof value === 'string' && (value === '/' || /^\/[a-z0-9]+(?:[/-][a-z0-9]+)*$/.test(value)) && !reserved.test(value)
    ? true : 'Use a permanent public path outside reserved application routes.'
}

export function validSiteLink(value: unknown): true | string {
  if (value === undefined || value === null || value === '') return true
  return typeof value === 'string' && (/^\/(?!\/)[a-zA-Z0-9/_?=&%#.-]*$/.test(value) || /^#[a-z][a-z0-9-]*$/.test(value))
    ? true : 'Use a local path or section anchor.'
}

export function validPublicImage(value: unknown): true | string {
  if (value === undefined || value === null || value === '') return true
  return typeof value === 'string' && safePublicImage(value) ? true : 'Use an approved public image URL.'
}

export function hasForbiddenCopy(value: unknown): boolean {
  if (typeof value === 'string') return forbiddenWords.some(word => value.includes(word))
  if (Array.isArray(value)) return value.some(hasForbiddenCopy)
  return !!value && typeof value === 'object' && Object.values(value).some(hasForbiddenCopy)
}
