// מסע בנשימה, cycle 2. Seeded as drafts; every text needs Aharon's approval before status=approved.
// Source: Courses' handoff (daily copy approved for smoove). Welcome, survey and reminder copy are drafts.
import { introWhatsAppUrl } from '../landing/site.ts'
import { defaultSender } from './config.ts'
import { israelWinter } from './schedule.ts'

export const masaCourseSlug = 'masa-banishima'
// Approved sender for this course's emails (the config default; env can override).
export const masaSender = defaultSender
// The Zoom link is sent in the WhatsApp group, not in these emails.
export const zoomWhatsAppLine = 'קישור הזום יישלח בקבוצת הוואטסאפ לפני המפגש.'
// The closing survey opens for every enrolled learner at the closing-email time.
export const masaSurveyAfterOpensAt = israelWinter('2026-12-14', '12:00')
export type SeedEmail = {key: string; title: string; trigger: 'enrollment' | 'scheduled'; sendAt?: Date; sendUntil?: Date
  subject: string; body: string; ctaLabel?: string; ctaUrl?: string}

const sessionDays = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13']
const recordingDays = ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14']
const course = {ctaLabel: 'כניסה לקורס', ctaUrl: '{{courseUrl}}'}

export const masaCycle2Emails: SeedEmail[] = [
  {key: 'welcome', title: 'ברוכים הבאים (מיד אחרי הרשמה)', trigger: 'enrollment', sendUntil: israelWinter('2026-12-14', '23:00'),
    subject: 'ברוכים הבאים למסע בנשימה',
    body: `היי {{firstName}},

שמחים שהצטרפת ל{{courseTitle}}. המפגשים החיים הם שבעה ערבים רצופים, מיום שני 7.12 עד 13.12, בשעה 21:00, בזום.

ב-6.12 בשעה 20:00 מתקיים ערב מבוא חינמי בזום. קישור הזום ישותף בקבוצת הוואטסאפ.

הכניסה לקורס היא עם חשבון Google של כתובת המייל שאיתה נרשמת. שם יחכו לך פרטי המפגשים, ובכל בוקר הקלטת המפגש של הערב הקודם.

כל העדכונים השוטפים עוברים בקבוצת הוואטסאפ: ${introWhatsAppUrl}

נתראה במפגש הקרוב.`, ...course},
  {key: 'opening-survey', title: 'שאלון פתיחה (7.12 12:00)', trigger: 'scheduled',
    sendAt: israelWinter('2026-12-07', '12:00'), sendUntil: israelWinter('2026-12-13', '21:00'),
    subject: 'לפני שמתחילים: שאלון פתיחה קצר',
    body: `היי {{firstName}},

המפגש הראשון הוא ביום שני, 7.12, בשעה 21:00.

לפני שמתחילים, נשמח שתמלא/י שאלון פתיחה קצר. הוא מופיע מיד בכניסה לקורס ולוקח כמה דקות.`,
    ctaLabel: 'לשאלון הפתיחה', ctaUrl: '{{courseUrl}}/survey'},
  ...recordingDays.map((day, index): SeedEmail => ({
    key: `day-${index + 1}`, title: `יום ${index + 1}: הקלטה (${day.slice(8, 10)}.12 08:00)`, trigger: 'scheduled',
    sendAt: israelWinter(day, '08:00'),
    subject: index < 6 ? `הקלטת מפגש ${index + 1} מחכה לכם` : 'הקלטת המפגש האחרון מחכה לכם',
    body: index < 6
      ? `הקלטת מפגש מספר ${index + 1} מחכה לכם בקורס. נתראה הערב ב-21:00!`
      : 'הקלטת המפגש האחרון מחכה לכם בקורס.',
    ...course,
  })),
  ...sessionDays.map((day, index): SeedEmail => ({
    key: `reminder-${index + 1}`, title: `תזכורת מפגש ${index + 1} (${day.slice(8, 10)}.12 20:30)`, trigger: 'scheduled',
    sendAt: israelWinter(day, '20:30'), sendUntil: israelWinter(day, '21:00'),
    subject: `בעוד חצי שעה: מפגש ${index + 1} של מסע בנשימה`,
    body: `היי {{firstName}},

בעוד חצי שעה, ב-21:00, מתחילים את מפגש ${index + 1}.

${zoomWhatsAppLine}`,
  })),
  {key: 'closing-survey', title: 'שאלון סיום (14.12 12:00)', trigger: 'scheduled',
    sendAt: israelWinter('2026-12-14', '12:00'), sendUntil: israelWinter('2026-12-21', '12:00'),
    subject: 'סיימנו את המסע: שאלון סיום קצר',
    body: `היי {{firstName}},

תודה שהיית איתנו בשבעת הערבים של {{courseTitle}}.

נשמח מאוד שתמלא/י שאלון סיום קצר. הוא מחכה לך בעמוד הקורס, ועוזר לנו לשפר את המחזור הבא.`,
    ctaLabel: 'לשאלון הסיום', ctaUrl: '{{courseUrl}}/survey'},
]
