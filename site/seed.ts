import {seedJourney} from './journey.ts'
import type {Payload, RequiredDataFromCollectionSlug} from 'payload'
import {parseManual} from '../content/manual-system.ts'
import manualSource from '../content/manual-ro-vortex.json' with {type: 'json'}
import {appEnvironment} from '../staging/environment.ts'

// Temporary authored copy. This is the single source used to seed owned site
// documents. Existing documents (including editor changes) are never overwritten.
const mountain = 'https://images.unsplash.com/photo-1506905925346-21bda4d32df4?auto=format&fit=crop&w=1800&q=85'
const forest = 'https://images.unsplash.com/photo-1441974231531-c6227db76b6e?auto=format&fit=crop&w=1000&q=85'
const sea = 'https://images.unsplash.com/photo-1505142468610-359e7d316be0?auto=format&fit=crop&w=1200&q=85'
const signup = (topic: 'space' | 'water') => ({
  enabled: true, topic, nameLabel: 'השם שלך', emailLabel: 'כתובת האימייל שלך',
  consentLabel: 'אשמח לקבל מאהרון עדכונים על המרחב ועל קורסים חדשים. אפשר לבקש הסרה בכל עת.',
  submitLabel: 'אשמח לשמוע כשייפתח', successMessage: 'תודה, הבקשה שלך נשמרה.',
  errorMessage: 'הבקשה לא נשמרה. אפשר לבדוק את הפרטים ולנסות שוב בעוד מעט.',
})
type PageData = RequiredDataFromCollectionSlug<'site-pages'>
export const homeSeed: PageData = {
  title: 'משחק היצירה · המרחב הדיגיטלי', path: '/', _status: 'published',
  seo: {title: 'משחק היצירה | המרחב הדיגיטלי של אהרון כהן', description: 'נשימה, מים ומערכות במרחב אחד. מסע בנשימה: שבעה ערבים חיים בשיטת דממה חיה, עם אהרון כהן.', image: mountain},
  sections: [
    {type: 'hero', anchor: 'space', eyebrow: 'משחק היצירה', title: 'לנשום עמוק.\nלפתוח מרחב.',
      body: 'המרחב הדיגיטלי של המשחק — המקום שבו אני מחבר נשימה, מים ומערכות לחקירה ולתרגול בחיי היום־יום.',
      image: mountain, imageAlt: 'רכסי הרים נפתחים מעל שכבות של עננים באור ראשון', imageCredit: 'Sam Ferrara / Unsplash',
      primaryLabel: 'למסע בנשימה', primaryHref: '/courses/masa-banishima', secondaryLabel: 'לגלות את המרחב', secondaryHref: '#explore', note: 'עם אהרון כהן · נשימה, מים ומערכות'},
    {type: 'cards', anchor: 'explore', eyebrow: 'שלוש דרכים להיכנס', title: 'מה יש במרחב',
      body: 'אני אוהב להתחיל משאלה, לפגוש אותה בהתנסות, ולגלות מה נפתח בדרך. כאן נמצאים הדברים שאני בונה ומשתף.', primaryLabel: 'לכל הקורסים במרחב', primaryHref: '/courses', entries: [
        {title: 'נשימה', body: 'מסע בנשימה — שבעה ערבים רצופים של עבודת נשימה עמוקה ואינטנסיבית בשיטת «דממה חיה». מפגשים חיים, ערב אחרי ערב.', href: '/courses/masa-banishima', linkLabel: 'להכיר את המסע', image: forest, imageAlt: 'אור חודר דרך צמרות יער אל שביל פתוח', imageCredit: 'Lukasz Szmigiel / Unsplash', icon: 'breath'},
        {title: 'מים', body: '«מים מרווים» הוא קורס שאני מכין על התייבשות כרונית ועל המקום של מים בחיי היום־יום. אפשר להשאיר בקשה לעדכון כשהפרטים ייפתחו.', href: '/water', linkLabel: 'להציץ למה שנבנה', image: sea, imageAlt: 'מים צלולים פוגשים רצועת חוף בהירה', imageCredit: 'Shifaaz shamoon / Unsplash', icon: 'water'},
        {title: 'מערכות', body: 'אני משתף גם את הצד המעשי: מדריכים, חיבורים ומערכות שאפשר להבין ולבנות. נקודת הכניסה היא מדריך למערכת אוסמוזה הפוכה עם וורטקס.', href: '/systems/manual-ro-vortex', linkLabel: 'לפתוח את המדריך', image: mountain, imageAlt: 'קווי רכסים ושכבות נוף הנפגשים במרחב', imageCredit: 'Sam Ferrara / Unsplash', icon: 'system'},
      ]},
    {type: 'richText', anchor: 'method', eyebrow: 'הדרך שאני מתרגל', title: 'דממה חיה.\nעבודה עמוקה, שקט מבפנים.',
      body: '«דממה חיה» היא שיטה של עבודת נשימה פעילה, מעמיקה, מדורגת ורציפה, שבניתי בשביל כניסה לשקט.\nראיתי איך השקט שאחרי מפגש חד־פעמי מתפוגג מהר. לכן בניתי תהליך שחוזרים אליו בכל ערב במשך שבוע: לתת להתנסות זמן, רצף ומקום בתוך החיים.\nזו עבודת נשימה עמוקה ואינטנסיבית. אני מוביל אותה בהדרגה, עם תשומת לב לגבולות האישיים ועם אפשרות להאט או לעצור בכל רגע.',
      note: 'שבעה ערבים רצופים. בכל ערב נפגשים, נושמים ומעמיקים.', primaryLabel: 'עוד על דממה חיה', primaryHref: '/courses/masa-banishima#journey'},
    {type: 'steps', anchor: 'how', eyebrow: 'מהצעד הראשון והלאה', title: 'איך המסע עובד', entries: [
      {title: 'הרשמה', body: 'אני מזמין לקרוא את פרטי המסע ואת תנאי ההשתתפות, ולהשלים את ההרשמה בעמוד הקורס.', icon: 'register'},
      {title: 'שבעה ערבים חיים', body: 'נפגשים אונליין בכל ערב במשך שבוע. אני מנחה עבודת נשימה פעילה ומדורגת, בתוך רצף אחד.', icon: 'evenings'},
      {title: 'תרגול והתנסות', body: 'נותנים לנשימה ולשקט מקום חוזר. כל ערב מוסיף עוד היכרות עם התהליך ועם הקצב האישי.', icon: 'breath'},
      {title: 'ממשיכים מכאן', body: 'השבוע הוא נקודת התחלה. את ההתנסות אפשר לקחת הלאה אל התרגול ואל חיי היום־יום.', icon: 'continue'},
    ]},
    {type: 'stats', anchor: 'results', eyebrow: 'מתוך המחזור הקודם', title: 'מה המשתתפים\nדיווחו שהשתנה',
      body: 'לפני המסע ואחריו, שישה משתתפים דירגו את החוויה שלהם בסולם 0–10. אלה הממוצעים שלהם — תמונה אישית של קבוצה קטנה, ללא טענה קלינית או הבטחה לתוצאה.',
      primaryLabel: 'לפני', secondaryLabel: 'אחרי', note: 'ממוצעי סקר של משתתפים, n=6', entries: [
        {title: 'שקט פנימי', before: 6.2, after: 8.5}, {title: 'חיוניות', before: 6.8, after: 8.3},
        {title: 'בהירות מחשבתית', before: 6.8, after: 8.2}, {title: 'תחושה רגשית', before: 7, after: 8.3},
        {title: 'איכות שינה', before: 6.7, after: 8}, {title: 'נוחות נשימה', before: 7, after: 8.3},
        {title: 'ריכוז', before: 7, after: 8.2}, {title: 'קלות בגוף', before: 7.2, after: 8.3},
      ]},
    {type: 'richText', anchor: 'about', eyebrow: 'נעים להכיר', title: 'אני אהרון כהן.',
      body: 'אני בונה את המרחב הזה מתוך הסקרנות שלי לאופן שבו אנחנו חיים, לומדים ויוצרים. הנשימה היא אחת הדרכים שבהן אני חוקר את המפגש בין עשייה עמוקה לבין שקט.\nאת «דממה חיה» בניתי מתוך התרגול שלי ומתוך הרצון לחלוק דרך שאפשר להתנסות בה יחד. לצד הנשימה אני חוקר מים, מפרק מערכות לגורמים, ומנסה להפוך רעיונות למשהו שאפשר לפגוש במציאות.\nאני מזמין אותך להיכנס דרך מה שמסקרן אותך עכשיו. המרחב ממשיך להיבנות, צעד אחר צעד.',
      imageAlt: 'אהרון כהן · מקום לצילום אישי', note: 'סקרנות. התנסות. יצירה.'},
    {type: 'faq', anchor: 'questions', eyebrow: 'לפני שנכנסים', title: 'כמה שאלות טובות', entries: [
      {title: 'אפשר להצטרף בלי ניסיון קודם בנשימה?', body: 'כן. אני בונה את ההנחיה בהדרגה ומסביר את העבודה לאורך הדרך. חשוב לקרוא את פרטי ההשתתפות בעמוד המסע ולבחון את ההתאמה האישית לפני ההרשמה.'},
      {title: 'למה דווקא שבעה ערבים ברצף?', body: 'השקט שמגיע אחרי מפגש אחד יכול להתפוגג מהר. בחרתי ברצף של שבוע כדי לחזור אל התרגול מדי ערב ולתת לו מקום בתוך החיים.'},
      {title: 'איזו עבודת נשימה מתרגלים?', body: 'אני מנחה עבודת נשימה פעילה, עמוקה ואינטנסיבית בשיטת «דממה חיה». התהליך מדורג, וכל משתתף מוזמן להקשיב לגבולות שלו, להאט או לעצור.'},
      {title: 'איך בודקים אם המסע מתאים לי?', body: 'בעמוד המסע נמצאים פרטי ההשתתפות והצהרת הבריאות. אני מזמין לקרוא אותם בתשומת לב לפני ההרשמה. זו עבודת נשימה, ולא טיפול או תחליף לייעוץ מקצועי.'},
      {title: 'מתי ייפתח הקורס על מים?', body: '«מים מרווים» עדיין בהכנה, ועוד לא פרסמתי מועד. אפשר להשאיר בקשה לעדכון בעמוד המים, ואשתף כשהפרטים יהיו מוכנים.'},
      {title: 'מה יופיע בעדכונים מהמרחב?', body: 'אני מתכוון לשתף בפתיחת מחזורים, בתכנים חדשים ובהתקדמות הקורס על מים. אפשר לבחור להישאר בקשר, ולבקש הסרה בכל עת.'},
    ]},
    {type: 'cta', anchor: 'updates', eyebrow: 'ממשיכים להיפגש', title: 'כשמשהו חדש ייפתח,\nאשמח לשתף אותך.',
      body: 'מחזור חדש של מסע בנשימה, הקורס על מים, או משהו מעניין שנולד בדרך. אפשר להשאיר כאן בקשה לעדכונים ממני.', signup: signup('space')},
  ],
}
export const waterSeed: PageData = {
  title: 'מים מרווים', path: '/water', _status: 'published',
  seo: {title: 'מים מרווים | עם אהרון כהן', description: 'קורס בהכנה על התייבשות כרונית והמקום של מים בחיי היום־יום. בקשה לעדכון כשהפרטים ייפתחו.', image: sea},
  sections: [
    {type: 'hero', anchor: 'water', eyebrow: 'מים מרווים · קורס בהכנה', title: 'לפגוש מחדש\nאת המים.', body: 'אני מכין קורס על התייבשות כרונית ועל המקום של מים בחיי היום־יום. הפרטים עדיין נבנים; כאן אפשר להישאר קרוב למה שמתפתח.', image: sea, imageAlt: 'גלים רכים וצבעי טורקיז בשולי החוף', imageCredit: 'Shifaaz shamoon / Unsplash', primaryLabel: 'לעדכון כשהקורס ייפתח', primaryHref: '#water-updates', secondaryLabel: 'בחזרה למרחב', secondaryHref: '/'},
    {type: 'richText', anchor: 'water-story', eyebrow: 'שאלה יומיומית, מבט חדש', title: 'יש עוד מה לגלות\nבתוך כוס מים.', body: 'אני אוסף את השאלות, ההרגלים וההתנסויות שלי סביב מים לתוך מסגרת לימוד אחת. מעניין אותי להסתכל מקרוב על מה שנראה מובן מאליו, וליצור מקום לחקירה.\nהקורס עדיין בהכנה. כשיהיו מסגרת, תכנים ומועד, אפרסם כאן את הפרטים המלאים. התוכן מיועד ללמידה כללית ואינו ייעוץ רפואי.', note: '«מים מרווים» · פרטים ומועד יפורסמו בהמשך'},
    {type: 'cta', anchor: 'water-updates', eyebrow: 'להישאר בתמונה', title: 'ניפגש כשהפרטים\nיהיו מוכנים.', body: 'אפשר להשאיר בקשה לעדכון ממני על «מים מרווים» ועל מה שמתפתח במרחב.', signup: signup('water')},
  ],
}
export const menuSeeds: RequiredDataFromCollectionSlug<'site-menus'>[] = [
  {key: 'primary', title: 'ניווט ראשי', _status: 'published', links: [
    {label: 'כל הקורסים', href: '/courses'}, {label: 'נשימה', href: '/courses/masa-banishima'}, {label: 'מים', href: '/water'}, {label: 'מערכות', href: '/systems'},
  ]},
  {key: 'footer', title: 'להמשיך לגלות', _status: 'published', footerTitle: 'משחק היצירה',
    footerText: 'מרחב של חקירה, תרגול והתנסות עם אהרון כהן.\nעבודת נשימה, לא טיפול או תחליף לייעוץ מקצועי.', copyright: '© אהרון כהן · משחק היצירה', links: [
      {label: 'המרחב הדיגיטלי', href: '/'}, {label: 'כל הקורסים', href: '/courses'},
      {label: 'מסע בנשימה', href: '/courses/masa-banishima'}, {label: 'מים מרווים', href: '/water'},
      {label: 'מערכות ומדריכים', href: '/systems'}, {label: 'הקורסים שלי', href: '/learn'}, {label: 'החשבון שלי', href: '/account'},
    ]},
]
// Authored metadata for the public Course projection. Exported separately so
// seed creates two new draft offerings without touching existing Course rows.
export const catalogMetadataSeed = [
  {display: 'open' as const, title: 'מסע בנשימה',
    description: 'אני מזמין לשבעה ערבים חיים של עבודת נשימה עמוקה ואינטנסיבית בשיטת «דממה חיה». נפגשים אונליין, ערב אחרי ערב, לחקירה ולתרגול משותף.',
    formatLabel: '7 ערבים חיים · אונליין', statusLabel: 'פתוח להרשמה', buttonLabel: 'לפרטים ולהרשמה',
    href: '/courses/masa-banishima', image: forest, imageAlt: 'אור נפתח בין צמרות יער', imageCredit: 'Lukasz Szmigiel / Unsplash'},
  {display: 'comingSoon' as const, title: 'התייבשות כרונית · «מים מרווים»',
    description: 'אני מכין קורס דיגיטלי על התייבשות כרונית ועל המקום של מים בחיי היום־יום. אפשר להשאיר בקשה לעדכון כשהפרטים ייפתחו.',
    formatLabel: 'קורס דיגיטלי', statusLabel: 'בקרוב', buttonLabel: 'לעדכון כשהקורס ייפתח',
    href: '/water#water-updates', image: sea, imageAlt: 'מים בגוני טורקיז בשולי החוף', imageCredit: 'Shifaaz shamoon / Unsplash'},
]

export const catalogSeed: PageData = {title: 'הקורסים במרחב', path: '/courses', _status: 'published',
  seo: {title: 'הקורסים במרחב | משחק היצירה', description: 'מסע בנשימה ומים מרווים — הקורסים והתהליכים שאני בונה במרחב.'},
  sections: [{type: 'cards', anchor: 'catalog', eyebrow: 'ללמוד מתוך התנסות', title: 'הקורסים במרחב', body: 'כאן אפשר לפגוש את התהליכים שאני בונה. פרטי ההשתתפות וההרשמה מופיעים בעמוד של כל קורס.'}]}


export const systemSeeds: RequiredDataFromCollectionSlug<'site-systems'>[] = [
  {title: parseManual(manualSource.markdown)[0].items[0], article: manualSource.markdown, slug: 'manual-ro-vortex', href: '/systems/manual-ro-vortex', _status: 'published'},
]

export async function seedSite(payload: Payload, localProof = false) {
  if (appEnvironment() !== 'staging' && !(localProof && appEnvironment() === 'local'
    && new URL(process.env.DATABASE_URL || '').hostname === '127.0.0.1')) throw new Error('Site seed is staging-only')
  await seedJourney(payload)
  // Chief-approved catalog-only offerings: create once under stable new slugs.
  // Existing courses, including hidden draft course4, are never updated.
  for (const [index, catalog] of catalogMetadataSeed.entries()) {
    const slug = ['site-catalog-masa', 'site-catalog-water'][index]
    const existing = await payload.find({collection: 'courses', overrideAccess: true, limit: 1, where: {slug: {equals: slug}}})
    if (!existing.totalDocs) await payload.create({collection: 'courses', overrideAccess: true,
      data: {title: catalog.title, slug, state: 'draft', format: 'document', catalog}})
  }
  for (const data of [homeSeed, waterSeed, catalogSeed]) {
    const existing = await payload.find({collection: 'site-pages', overrideAccess: true, limit: 1, where: {path: {equals: data.path}}})
    if (!existing.totalDocs) await payload.create({collection: 'site-pages', overrideAccess: true, data})
    else if (data.path === '/') {
      const page = await payload.findByID({collection: 'site-pages', id: existing.docs[0].id, draft: true, overrideAccess: true})
      const explore = page.sections.find(section => section.anchor === 'explore')
      // Add only the missing catalog CTA; preserve editor copy and pending drafts.
      if (page._status === 'published' && explore && !explore.primaryHref && !explore.primaryLabel) {
        await payload.update({collection: 'site-pages', id: page.id, overrideAccess: true,
          data: {sections: page.sections.map(section => section.id === explore.id
            ? {...section, primaryHref: '/courses', primaryLabel: homeSeed.sections[1].primaryLabel} : section)}})
      }
    }
  }
  for (const data of systemSeeds) {
    const existing = await payload.find({collection: 'site-systems', overrideAccess: true, limit: 1, where: {slug: {equals: data.slug}}})
    if (!existing.totalDocs) await payload.create({collection: 'site-systems', overrideAccess: true, data})
    else {
      const system = await payload.findByID({collection: 'site-systems', id: existing.docs[0].id, draft: true, overrideAccess: true})
      // Fill only the missing legacy body; preserve edits and pending drafts.
      if (system._status === 'published' && !system.article) await payload.update({collection: 'site-systems', id: system.id,
        overrideAccess: true, data: {article: data.article}})
    }
  }
  for (const data of menuSeeds) {
    const existing = await payload.find({collection: 'site-menus', overrideAccess: true, limit: 1, where: {key: {equals: data.key}}})
    if (!existing.totalDocs) await payload.create({collection: 'site-menus', overrideAccess: true, data})
    else {
      const menu = await payload.findByID({collection: 'site-menus', id: existing.docs[0].id, draft: true, overrideAccess: true})
      if (menu._status === 'published' && !menu.links.some(link => link.href === '/courses')) {
        const catalogLink = data.links.find(link => link.href === '/courses')!
        await payload.update({collection: 'site-menus', id: menu.id, overrideAccess: true,
          data: {links: [catalogLink, ...menu.links]}})
      }
    }
  }
}
