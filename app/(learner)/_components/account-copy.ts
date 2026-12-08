// User-visible copy for the signed-in learner account page (/account).
//
// The display name is editable through a dedicated CSRF-checked POST /account/name
// route. The users collection's `update` access stays admin-only and is NOT
// loosened: the route writes only the signed-in learner's own `name` field.
// The email stays read-only here and an empty stored name never falls back to it.
import type { DisplayNameErrorCode } from './account-name-validation.ts'

export const accountCopy = {
  pageTitle: 'החשבון שלי',
  nameLabel: 'שם',
  emptyName: 'לא צוין שם',
  emailLabel: 'אימייל Google',
  coursesHeading: 'הקורסים שלי',
  noCoursesTitle: 'עדיין אין לך קורסים פתוחים',
  noCoursesBody: 'אם נרשמת עם חשבון אחר, אפשר לצאת ולהתחבר אליו.',
  backToCourses: 'חזרה לקורסים שלי',
  nameEdit: {
    editLabel: 'עריכת שם',
    inputLabel: 'שם לתצוגה',
    helpText: 'עד 60 תווים. אותיות עבריות או לטיניות, רווחים, מקף וגרש.',
    save: 'שמירה',
    saving: 'שומר…',
    cancel: 'ביטול',
    errors: {
      'invalid-type': 'נא להזין שם.',
      empty: 'נא להזין שם.',
      'too-long': 'השם ארוך מדי. עד 60 תווים.',
      'invalid-characters': 'השם מכיל תווים שאינם מותרים. אפשר להשתמש באותיות עבריות או לטיניות, רווחים, מקף וגרש.',
    } satisfies Record<DisplayNameErrorCode, string>,
    genericError: 'לא ניתן לשמור את השם כרגע. נסו שוב.',
    requestError: 'השם לא נשמר. בדקו את החיבור ונסו שוב.',
  },
} as const

export const accountPageHref = '/account'
export const accountNavLabel = 'החשבון שלי'
