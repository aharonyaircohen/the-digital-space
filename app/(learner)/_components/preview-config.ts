// This starter experience ships disabled. It only carries a synthetic allowlisted DTO.
const localHost = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/

export function learnerPublicPreviewEnabled(host: string | null) {
  return process.env.NODE_ENV === 'development' &&
    !process.env.RENDER && !process.env.PAYLOAD_RENDER_STAGING &&
    process.env.TDSPACE_LOCAL_PUBLIC_PREVIEW === '1' &&
    typeof host === 'string' && localHost.test(host)
}

// Hosted availability is limited to the existing tdspace demo. Every data route
// still requires the existing learner session; this predicate is not authorization.
export function learnerPrivatePreviewEnabled(host: string | null) {
  return learnerPublicPreviewEnabled(host) ||
    process.env.RENDER === 'true' &&
    process.env.PAYLOAD_RENDER_STAGING === '1' &&
    process.env.RENDER_SERVICE_ID === 'srv-dc3itaq9lscs73b26tl0' &&
    process.env.RENDER_EXTERNAL_HOSTNAME === 'tdspace.onrender.com' &&
    host === 'tdspace.onrender.com'
}

export const previewCourse = {
  title: 'דממה חיה',
  summary: 'קורס דוגמה על יצירת רגע של שקט בתוך יום עמוס.',
  heading: 'לפנות מקום לשקט',
  description: 'היכרות עם רעיון הקורס: לעצור לרגע, לשים לב למה שקורה ולבחור איך להמשיך. הטקסט כאן הוא תוכן המחשה בלבד.',
  highlights: ['למצוא רגע לעצירה בתוך השגרה', 'להבחין במה שמושך את תשומת הלב', 'להכיר דרכים לפנות זמן לשקט'],
  overviewHref: '/courses/dmama-haya',
  signInHref: '/login?next=%2Flearn',
}

export const privatePreviewCourse = {
  ...previewCourse,
  overviewHref: '/learn/preview/dmama-haya',
  signInHref: '/learn',
}
