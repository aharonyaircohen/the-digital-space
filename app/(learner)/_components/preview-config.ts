import { isTdspaceStaging, localPreviewEnabled } from '../../../staging/environment'

const loopbackHost = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/

export function learnerPublicPreviewEnabled(host: string | null) {
  return localPreviewEnabled() && typeof host === 'string' && loopbackHost.test(host)
}

export function learnerPrivatePreviewEnabled(host: string | null) {
  return learnerPublicPreviewEnabled(host) || (isTdspaceStaging() && host === process.env.RENDER_EXTERNAL_HOSTNAME)
}

export const previewCourse = {
  title: 'דממה חיה',
  summary: 'קורס דוגמה על יצירת רגע של שקט בתוך יום עמוס.',
  heading: 'לפנות מקום לשקט',
  description: 'היכרות עם רעיון הקורס: לעצור לרגע, לשים לב למה שקורה ולבחור איך להמשיך. הטקסט כאן הוא תוכן המחשה בלבד.',
  highlights: ['למצוא רגע לעצירה בתוך השגרה', 'להבחין במה שמושך את תשומת הלב', 'להכיר דרכים לפנות זמן לשקט'],
  overviewHref: '/courses/masa-banishima',
  signInHref: '/login?next=%2Flearn',
}

export const privatePreviewCourse = {
  ...previewCourse,
  overviewHref: '/learn/preview/dmama-haya',
  signInHref: '/learn',
}
