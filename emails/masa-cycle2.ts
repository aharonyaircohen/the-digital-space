// January 17, 2027 draft source (historical filename retained for existing preview/seed consumers).
// Repository copy only: never rewrites approved CMS records or creates cohort bindings.
// Every changed text needs Business/Aharon approval before status=approved.
// Source: Courses' handoff (daily copy approved for smoove). Welcome, survey and reminder copy are drafts.
import { introWhatsAppUrl } from '../landing/site.ts'
import { defaultSender } from './config.ts'
import { israelWinter } from './schedule.ts'

export const masaCourseSlug = 'masa-banishima'
// Approved sender for this course's emails (the config default; env can override).
export const masaSender = defaultSender
// Aharon decision via Chief ask-3nqcia: session links go to WhatsApp before each evening.
export const masaMeetLine = 'קישור Google Meet יישלח בקבוצת הוואטסאפ לפני כל ערב.'
// The closing survey opens for every enrolled learner at the closing-email time.
export const masaSurveyAfterOpensAt = israelWinter('2027-01-24', '12:00')
// Remove this suffix (set to '') in one line if Aharon decides against recordings.
export const masaWelcomeRecordingSentence = ', ובכל בוקר הקלטת המפגש של הערב הקודם'
export type SeedEmail = {status?: 'draft' | 'paused'; key: string; title: string; trigger: 'enrollment' | 'scheduled'; sendAt?: Date; sendUntil?: Date
  subject: string; body: string; ctaLabel?: string; ctaUrl?: string}

const sessionDays = ['2027-01-17', '2027-01-18', '2027-01-19', '2027-01-20', '2027-01-21', '2027-01-22', '2027-01-23']
const recordingDays = ['2027-01-18', '2027-01-19', '2027-01-20', '2027-01-21', '2027-01-22', '2027-01-23', '2027-01-24']
const course = {ctaLabel: 'כניסה לקורס', ctaUrl: '{{courseUrl}}'}

export const masaCycle2Emails: SeedEmail[] = [
  {key: 'welcome', title: 'ברוכים הבאים (מיד אחרי הרשמה)', trigger: 'enrollment', sendUntil: israelWinter('2027-01-24', '23:00'),
    subject: 'ברוכים הבאים למסע בנשימה',
    body: `היי {{firstName}},

שמחים שהצטרפת לקורס {{courseTitle}}. המפגשים החיים הם שבעה ערבים רצופים, מיום ראשון 17.1.2027 עד 23.1.2027, בשעה 21:00, אונליין בגוגל מיט.

הכניסה לקורס היא עם חשבון Google של כתובת המייל שאיתה נרשמת. שם יחכו לך פרטי המפגשים${masaWelcomeRecordingSentence}.

כל העדכונים השוטפים עוברים בקבוצת הוואטסאפ: ${introWhatsAppUrl}

נתראה במפגש הקרוב.`, ...course},
  {key: 'opening-survey', title: 'שאלון פתיחה (17.1 12:00)', trigger: 'scheduled',
    sendAt: israelWinter('2027-01-17', '12:00'), sendUntil: israelWinter('2027-01-23', '21:00'),
    subject: 'לפני שמתחילים: שאלון פתיחה קצר',
    body: `היי {{firstName}},

המפגש הראשון הוא ביום ראשון, 17.1.2027, בשעה 21:00.

לפני שמתחילים, נשמח שתמלא/י שאלון פתיחה קצר. הוא מופיע מיד בכניסה לקורס ולוקח כמה דקות.`,
    ctaLabel: 'לשאלון הפתיחה', ctaUrl: '{{courseUrl}}/survey'},
  ...recordingDays.map((day, index): SeedEmail => ({
    status: 'paused', // HOLD: January recordings require Aharon's decision (tasks#149).
    key: `day-${index + 1}`, title: `יום ${index + 1}: הקלטה (${day.slice(8, 10)}.1 08:00)`, trigger: 'scheduled',
    sendAt: israelWinter(day, '08:00'),
    subject: index < 6 ? `הקלטת מפגש ${index + 1} מחכה לכם` : 'הקלטת המפגש האחרון מחכה לכם',
    body: index < 6
      ? `הקלטת מפגש מספר ${index + 1} מחכה לכם בקורס. נתראה הערב ב-21:00!`
      : 'הקלטת המפגש האחרון מחכה לכם בקורס.',
    ...course,
  })),
  ...sessionDays.map((day, index): SeedEmail => ({
    key: `reminder-${index + 1}`, title: `תזכורת מפגש ${index + 1} (${day.slice(8, 10)}.1 20:30)`, trigger: 'scheduled',
    sendAt: israelWinter(day, '20:30'), sendUntil: israelWinter(day, '21:00'),
    subject: `בעוד חצי שעה: מפגש ${index + 1} של מסע בנשימה`,
    body: `היי {{firstName}},

בעוד חצי שעה, ב-21:00, מתחילים את מפגש ${index + 1}.

${masaMeetLine}`,
  })),
  {key: 'closing-survey', title: 'שאלון סיום (24.1 12:00)', trigger: 'scheduled',
    sendAt: israelWinter('2027-01-24', '12:00'), sendUntil: israelWinter('2027-01-31', '12:00'),
    subject: 'סיימנו את המסע: שאלון סיום קצר',
    body: `היי {{firstName}},

תודה שהיית איתנו בשבעת הערבים של {{courseTitle}}.

נשמח מאוד שתמלא/י שאלון סיום קצר. הוא מחכה לך בעמוד הקורס, ועוזר לנו לשפר את המחזור הבא.`,
    ctaLabel: 'לשאלון הסיום', ctaUrl: '{{courseUrl}}/survey'},
]
