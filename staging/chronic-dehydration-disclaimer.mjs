// Aharon-approved replacement, December 2026. Preserve exact paragraphs and ASCII hyphens.
export const APPROVED_DISCLAIMER = `הבהרה חשובה

התוכן בקורס הזה הוא תוכן לימודי המשקף נקודת מבט ודרך הסתכלות אישית על תופעת ההתייבשות הכרונית - הזמנה לשיחה פתוחה עם הגוף, עם התודעה, ועם מה שאולי כבר קיים בתוכך ומבקש מילים.

אני לא רופא, ואיני מוסמך לאבחן, לרפא או לטפל במחלות. מה שתמצא כאן אינו ייעוץ או המלצה רפואית, ואינו תחליף לליווי של רופא או גורם רפואי מוסמך.

כל שינוי בהרגלי השתייה, התזונה או השגרה היומיומית הוא באחריותך האישית. אם יש מצב רפואי קיים, נטילת תרופות או כל ספק - מומלץ להתייעץ עם רופא לפני שמבצעים שינויים.`

// Only these exact previous generated bodies may be upgraded. Unknown CMS edits
// fail closed before writes; historical copy is retained solely as a test fixture.
export const PREVIOUS_INTRO_BODY_HASHES = Object.freeze([
  'c3745de97ec17a33ba4ec954015d28c292162890db7b4711292750e549af03d8',
  'c3fe325f498c077869d2562e36df6dd863e26eb8ae9843952e5d6d7c48ad8bbf',
])

// PostgreSQL JSONB and API serializers may reorder object keys. Preserve array
// order and all values while comparing the exact historical generated document.
export function canonicalBodyJSON(body) {
  return JSON.stringify(body, (_key, value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value)
}
