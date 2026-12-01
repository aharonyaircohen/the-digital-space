// User-visible copy for the signed-in learner account page (/account).
//
// The display name is deliberately read-only on this page: the users collection's
// `update` access is admin-only today, so a learner self-service name write would
// need field-level access, validation and a CSRF-safe mutation. It is intentionally
// out of scope; the stored name is rendered trimmed, and an empty stored value never
// falls back to the email here (the email is shown separately).
export const accountCopy = {
  pageTitle: 'החשבון שלי',
  nameLabel: 'שם',
  emptyName: 'לא צוין שם',
  emailLabel: 'אימייל Google',
  coursesHeading: 'הקורסים שלי',
  noCoursesTitle: 'עדיין אין לך קורסים פתוחים',
  noCoursesBody: 'אם נרשמת עם חשבון אחר, אפשר לצאת ולהתחבר אליו.',
  backToCourses: 'חזרה לקורסים שלי',
} as const

export const accountPageHref = '/account'
export const accountNavLabel = 'החשבון שלי'
