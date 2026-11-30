// Cycle-2 survey copy for masa-banishima, taken from smoove forms 627083 / 628061.
// The display name replaces "דממה חיה" only in titles, intro and thank-you text.
// Question wording, options, scales and optionality stay word-for-word with smoove.
// Do not run the seed against production without approval.
import { israelWinter } from '../emails/schedule.ts'
import type { Envelope, Question } from './domain'

export const masaCourseSlug = 'masa-banishima'
export const surveyDisplayName = 'מסע בנשימה'
export const masaSurveyAfterOpensAt = israelWinter('2026-12-14', '12:00')

const named = (text: string) => text.replaceAll('דממה חיה', surveyDisplayName)

const scale = (label: string, low: string, high: string, key?: string): Question => ({
  kind: 'scale', label, low, high, min: 0, max: 10, required: false, ...(key ? {key} : {}),
})

// Keep the 0–10 end labels inside the question text, as in smoove, and also in low/high.
// Pairing: surveys/domain.ts pairKey/pairQuestions pairs scale questions by explicit key,
// or by `scale:${label}` when kind+range match. These 9 Masa ratings are the shared
// opening/closing comparison pairs, so each gets an explicit stable key. Closing-only
// choice/text questions and the opening free-text intentionally have no comparison key.
const ratingQuestions: Question[] = [
  scale('איך היית מדרג/ת את ההרגשה הגופנית הכללית שלך ביומיים האחרונים? 0 - לא טובה כלל; 10 - טובה מאוד.', 'לא טובה כלל', 'טובה מאוד', 'physical'),
  scale('איך היית מדרג/ת את ההרגשה הרגשית הכללית שלך ביומיים האחרונים? 0 - לא טובה כלל; 10 - טובה מאוד.', 'לא טובה כלל', 'טובה מאוד', 'emotional'),
  scale('עד כמה הרגשת רוגע ושקט פנימי ביומיים האחרונים? 0 - אין תחושת רוגע; 10 - רוגע רב.', 'אין תחושת רוגע', 'רוגע רב', 'calm'),
  scale('עד כמה הרגשת נינוחות בגוף ביומיים האחרונים? 0 - לא נינוח/ה כלל; 10 - נינוח/ה מאוד.', 'לא נינוח/ה כלל', 'נינוח/ה מאוד', 'body-ease'),
  scale('עד כמה הנשימה הטבעית שלך הייתה נוחה ביומיים האחרונים? 0 - לא נוחה כלל; 10 - נוחה מאוד.', 'לא נוחה כלל', 'נוחה מאוד', 'breath'),
  scale('עד כמה המחשבות שלך היו בהירות ביומיים האחרונים? 0 - המחשבות מעורפלות מאוד; 10 - המחשבות ברורות מאוד.', 'המחשבות מעורפלות מאוד', 'המחשבות ברורות מאוד', 'clarity'),
  scale('עד כמה הצלחת להתרכז בפעילויות היומיום ביומיים האחרונים? 0 - התקשיתי מאוד להתרכז; 10 - מצליח/ה להתרכז היטב.', 'התקשיתי מאוד להתרכז', 'מצליח/ה להתרכז היטב', 'focus'),
  scale('איך היית מדרג/ת את רמת החיוניות והאנרגיה שלך ביומיים האחרונים? 0 - מעטות מאוד; 10 - רבות מאוד.', 'מעטות מאוד', 'רבות מאוד', 'vitality'),
  scale('איך היית מדרג/ת את איכות השינה שלך בשני הלילות האחרונים? 0 - גרועה מאוד; 10 - טובה מאוד.', 'גרועה מאוד', 'טובה מאוד', 'sleep'),
]

const choice = (label: string, options: string[]): Question => ({
  kind: 'choice', label, options, placeholder: 'בחירה', required: false,
})

export const masaOpeningQuestions: Question[] = [
  ...ratingQuestions,
  {
    kind: 'text', required: false,
    label: 'האם יש משהו נוסף שחשוב לך לציין על ההרגשה שלך ביומיים האחרונים?',
    help: 'לא חובה. אפשר לכתוב בקצרה, בלי שמות או פרטים רפואיים מזהים.',
  },
]

export const masaClosingQuestions: Question[] = [
  ...ratingQuestions,
  choice('בלילה שאחרי המפגש האחרון שבו השתתפת, איך ישנת לעומת לילה רגיל?',
    ['הרבה פחות טוב', 'קצת פחות טוב', 'בערך כרגיל', 'קצת יותר טוב', 'הרבה יותר טוב', 'לא זוכר/ת', 'לא השתתפתי במפגש']),
  choice('בכמה מ־7 המפגשים השתתפת בזמן אמת?',
    ['0', '1', '2', '3', '4', '5', '6', '7']),
  choice('בכמה מ־7 המפגשים השתתפת בסך הכול, בזמן אמת או בצפייה בהקלטה? אם השתתפת במפגש בזמן אמת וגם צפית בהקלטה שלו, יש לספור אותו פעם אחת.',
    ['0', '1', '2', '3', '4', '5', '6', '7']),
  choice('יש לך עניין בסדרת המשך עם מספר מפגשים קבוע?',
    ['כן', 'אולי – אשמח לשמוע פרטים', 'לא כרגע']),
  choice('יש לך עניין בקהילה שבועית להעמקת התרגול?',
    ['כן', 'אולי – אשמח לשמוע פרטים', 'לא כרגע']),
  choice('באיזו תדירות תרגלת לבד בין המפגשים?',
    ['לא תרגלתי', 'פעם אחת', 'כמה פעמים', 'כמעט כל יום']),
  {kind: 'text', required: false, label: 'מה תרצה לקחת מהאתגר להמשך?'},
  {kind: 'text', required: false, label: 'מה היית משנה באתגר?'},
]

export const masaOpeningEnvelope: Envelope = {
  title: named('דממה חיה - שאלון פתיחה'),
  intro: `לפני שמתחילים, נקדיש רגע לראות איך אנחנו מגיעים לאתגר.
התייחסו ליומיים האחרונים, ובשאלת השינה לשני הלילות האחרונים.

אין תשובות נכונות. כל שאלה לבחירתכם.

התשובות נשמרות במערכת ונגישות ליאיר לצורך ליווי האתגר. אין צורך לציין פרטים רפואיים או פרטים מזהים על אחרים.`,
  thanks: named(`תודה על המענה
השאלון נשלח
אפשר להמשיך לדממה חיה בקצב שלך.`),
  submitLabel: 'שליחה והמשך',
}

export const masaClosingEnvelope: Envelope = {
  title: named('דממה חיה - שאלון סיום'),
  intro: named(`תודה שהשתתפתם בדממה חיה.
בשאלות הדירוג התייחסו ליומיים האחרונים. בשאלת השינה - לשני הלילות האחרונים.
כל השאלות רשות. התשובות נשמרות במרחב הדיגיטלי ונגישות ליאיר. אין צורך לציין פרטים רפואיים או מזהים על אחרים.`),
  thanks: named('תודה על המענה ועל ההשתתפות בדממה חיה.'),
  submitLabel: 'שליחה',
}
