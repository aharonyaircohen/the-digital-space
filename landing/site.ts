export const landingSlug = 'masa-banishima'
export const landingPath = '/courses/masa-banishima'
export const consentPath = '/courses/masa-banishima/consent'
export const consentSubmitPath = '/courses/masa-banishima/consent/submit'
export const welcomePath = '/courses/masa-banishima/welcome'
export const introWhatsAppUrl = 'https://chat.whatsapp.com/F1vtwpZK33Z3ZZc3bA03Ie'
export const scholarshipFieldLabel = 'קוד מלגה (הנחה מלאה)'
export const scholarshipFieldHint = 'קוד להנחה חלקית מזינים בעמוד התשלום של Grow, לא כאן.'
export const landingTitle = 'מסע בנשימה'
export const landingTagline = 'שבעה ערבים של נשימה ושקט'
export const landingDescription = 'מסע בנשימה: שבעה ערבים רצופים של תרגול נשימה ושקט במפגשים חיים אונליין, גם למי שלא תרגל בעבר.'
export const safetyWordingVersion = 'v1'
export const safetyWording = 'הנשימה בעבודה הזו חזקה, ולפעמים עולות ממנה תחושות שלא ציפית להן. זו לא עבודה לכולם, נרשמים רק אם זה מרגיש לכם נכון.'

export function landingOrigin() {
  const raw = process.env.SERVER_URL || process.env.NEXT_PUBLIC_SERVER_URL
  if (raw) {
    try {
      return new URL(raw).origin
    } catch {
      // Fall through to the production origin used for share tags.
    }
  }
  return 'https://tdspace.onrender.com'
}

export function landingCanonical() {
  return landingOrigin() + landingPath
}

export function landingAsset(path: string) {
  return `/courses/masa-banishima/${path}`
}
