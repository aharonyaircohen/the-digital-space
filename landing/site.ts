export const landingSlug = 'masa-banishima'
export const landingPath = '/courses/masa-banishima'
export const consentPath = '/courses/masa-banishima/consent'
export const consentSubmitPath = '/courses/masa-banishima/consent/submit'
export const welcomePath = '/courses/masa-banishima/welcome'
export const introWhatsAppUrl = 'https://chat.whatsapp.com/F1vtwpZK33Z3ZZc3bA03Ie'
export const scholarshipFieldLabel = 'קוד מלגה'
export const scholarshipFieldHint = 'קוד להנחה חלקית מזינים בעמוד התשלום של Grow, לא כאן.'
export const landingTitle = 'מסע בנשימה'
export const landingTagline = 'כניסה לשקט דרך הנשימה'
export const landingDescription = 'אתגר מסע בנשימה: שבעה ערבים רצופים בשיטת דממה חיה, במפגשים חיים אונליין. זו עבודת נשימה פעילה, לא הרפיה.'
export const landingPriceLabel = '520 ₪'
export const safetyWordingVersion = 'v1'
export const safetyWording = 'הנשימה בעבודה הזו חזקה, ולפעמים עולות ממנה תחושות שלא ציפית להן. זו לא עבודה לכולם, נרשמים רק אם זה מרגיש לכם נכון.'

// Cycle-2 dates were postponed. While false, the public landing page hides the
// intro-evening section and all dated copy, showing the "new date coming soon" line
// instead. Flip to true when the new dates are announced to restore the dated copy.
export const courseDatesAnnounced = false

export function landingOrigin() {
  const raw = process.env.SERVER_URL || process.env.NEXT_PUBLIC_SERVER_URL
  if (raw) {
    try {
      return new URL(raw).origin
    } catch {
      // Fall through to the production origin used for share tags.
    }
  }
  return 'https://gameofcreation.tech'
}

export function landingCanonical() {
  return landingOrigin() + landingPath
}

export function landingAsset(path: string) {
  return `/courses/masa-banishima/${path}`
}

// Israel standard time (UTC+2) applies throughout December 2026.
// After this instant the intro-evening section and its CTAs leave the landing page.
export const introEveningCutoff = new Date('2026-12-06T22:00:00+02:00')

// ISR interval for `/courses/masa-banishima`. Short enough that the cut-off appears
// without a deploy, long enough that the page stays cached and fast.
// The page must export `const revalidate = 300` as a literal; Next.js cannot follow this constant.
export const landingRevalidateSeconds = 300

// Whether paid registration stays open. Default true; not wired to any visible copy yet
// (closing registration after 7.12 is still an open decision, see product backlog P8).
export const registrationOpen = true

export function isIntroEveningVisible(now = new Date()) {
  return now.getTime() < introEveningCutoff.getTime()
}
