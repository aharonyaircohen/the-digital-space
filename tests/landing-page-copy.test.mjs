import {journeySeedCopy} from '../site/journey.ts'
import {journeySource} from './journey-source.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import ts from 'typescript'
import * as seo from '../site/seo.ts'
import * as landingSite from '../landing/site.ts'
import { readFileSync } from 'node:fs'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')

const page = journeySource()
const landingNav = read('../app/(landing)/courses/masa-banishima/_components/LandingNav.tsx')
const consentPage = read('../app/(landing)/courses/masa-banishima/consent/page.tsx')
const welcomePage = read('../app/(landing)/courses/masa-banishima/welcome/page.tsx')
const css = read('../public/courses/masa-banishima/design.css')
const tokens = read('../app/tokens.css')
const consentCss = read('../public/courses/masa-banishima/consent.css')

// Top-level imports from landing/site.ts
import { landingPriceLabel, landingTagline, landingDescription, safetyWording, courseDatesAnnounced } from '../landing/site.ts'

// Helper to check order of sections in page.tsx
function checkSectionOrder(source, markers) {
  let lastIndex = -1
  for (const marker of markers) {
    const index = source.indexOf(marker, lastIndex + 1)
    assert.ok(index !== -1, `Marker not found: ${marker}`)
    assert.ok(index > lastIndex, `Section order violation: ${marker} appears before previous marker`)
    lastIndex = index
  }
}

test('section order in page.tsx matches approved DOM order', () => {
  checkSectionOrder(page, [
    '<LandingNav/>',                    // Nav / mast (now a component)
    'className="hero"',                    // Hero
    'id="journey"',                        // #journey (shiva avarim)
    '<strong>דממה חיה</strong> היא שיטה של עבודת נשימה פעילה', // Text 1 paragraph 1
    'זו לא הרפיה. נושמים באופן פעיל ועוצמתי', // Text 1 paragraph 2
    'עבודה עוצמתית דורשת אחריות',          // Text 1 paragraph 3
    'למה שבעה ערבים ברצף',                 // Text 1 paragraph 4
    'נפגשים בכל ערב, עד שעה, בתרגול קבוצתי חי', // Frame sentence
    'לא צריך להגיע רגוע כדי להתחיל',       // Journey foot
    'id="practice"',                       // #practice
    'מה עושים במפגשים?',                   // Practice heading
    'זו עבודת נשימה פעילה ומעמיקה. אין צורך בניסיון קודם. עבודה עוצמתית דורשת אחריות', // Practice body
    'id="guide-title"',                    // Guide block (למי זה מתאים)
    'גם אם זו<br /><span>הפעם הראשונה.</span>', // Guide heading
    'אם הימים שלך עמוסים וקשה לך לעבור מהם לשקט, אפשר להתחיל כאן. זו עבודת נשימה פעילה ומעמיקה, לא הרפיה, ואין צורך בניסיון קודם', // Guide body
    'id="intro-evening"',                  // #intro-evening (conditional)
    'id="research"',                       // NEW #research section
    'מה אומר המחקר',                       // Research heading
    'המחקרים שאספנו לא בדקו את <strong>דממה חיה</strong> עצמה, אבל הם נוגעים ברכיבים שלה', // Research sentence
    'https://aharonyaircohen.github.io/breath-and-silence-site/', // Research link href (appears before link text in JSX source)
    'לאתר המחקרים',                       // Research link text
    'id="previous-results"',               // #previous-results
    'מה דיווחו המשתתפים',                 // Previous results heading
    '7 זוגות של דירוג לפני ואחרי תרגול',  // Stress chart count updated
    'למקור: תוצאות דממה חיה',            // Existing results link
    'id="faq"',                            // #faq
    'צריך ניסיון בנשימה או במדיטציה?',   // FAQ Q1
    'לא. ההסברים מתחילים מהבסיס, ואפשר להאט, לעבור לנשימה טבעית, לדלג על חלק או לעצור בכל רגע', // FAQ A1 updated
    'מה אם אני רוצה לעצור באמצע?',       // FAQ Q4
    'ההשתתפות לבחירתך. אפשר להאט, לעבור לנשימה טבעית, לדלג על חלק או לעצור בכל רגע. אין חובה לעצום עיניים או לשתף משהו אישי', // FAQ A4 updated
    'id="details"',                        // #details
    'שבעה ערבים רצופים בשיטת דממה חיה, במפגשים חיים אונליין, עם דרך להמשיך לתרגל גם למחרת', // Details paragraph updated
    'עבודת נשימה, לא טיפול או תחליף לייעוץ מקצועי.', // Footer (updated)
  ])
})

test('results-summary table is removed from page.tsx', () => {
  assert.ok(!page.includes('id="results-summary"'), 'results-summary section should be removed')
  assert.ok(!page.includes('תוצאות מהמחזור הקודם'), 'Table heading should be removed')
  assert.ok(!page.includes('ציונים ממוצעים לפי דיווח עצמי של 5 משתתפים מהמחזור הקודם'), 'Table caption should be removed')
  assert.ok(!page.includes('לגרף השבועי המלא'), 'Table link should be removed')
  assert.ok(!page.includes('className="results-summary"'), 'results-summary class should be removed')
})

test('unique section IDs appear exactly once in page.tsx', () => {
  // Helper to count occurrences of a substring
  const countOccurrences = (str, substr) => str.split(substr).length - 1

  assert.equal(countOccurrences(page, 'id="journey"'), 1, 'id="journey" should appear exactly once')
  assert.equal(countOccurrences(page, 'id="guide-title"'), 1, 'id="guide-title" should appear exactly once')
  assert.equal(countOccurrences(page, 'id="research"'), 1, 'id="research" should appear exactly once')
  assert.equal(countOccurrences(page, 'id="results-summary"'), 0, 'id="results-summary" should not appear')
})

test('charts remain in previous-results section', () => {
  assert.ok(page.includes('id="previous-results"'), 'previous-results section should exist')
  assert.ok(page.includes('מה דיווחו המשתתפים'), 'Charts heading should exist')
  assert.ok(page.includes('6.7'), 'Stress opening value 6.7 should remain')
  assert.ok(page.includes('3.3'), 'Stress ending value 3.3 should remain')
  assert.ok(page.includes('סך הכול משתתפים: 6'), 'Week-after participant count should remain')
  assert.ok(page.includes('https://aharonyaircohen.github.io/breath-and-silence-site/results/'), 'Results source link should remain')
})

test('wording fixes are applied in page.tsx', () => {
  // 1. Hero subtitle
  assert.ok(page.includes('אתגר מסע בנשימה: שבעה ערבים רצופים בשיטת דממה חיה, במפגשים חיים אונליין.'), 'Hero subtitle should be updated')
  assert.ok(!page.includes('תהליך חווייתי מדורג ומעמיק של עבודת נשימה, בשבעה ערבים רצופים במפגשים חיים אונליין.'), 'Old hero subtitle should be gone')

  // 2. Browser title handled by landingTagline test below

  // 3. landingDescription and og/twitter descriptions handled by site.ts and metadata tests below

  // 5. Practice body
  assert.ok(page.includes('זו עבודת נשימה פעילה ומעמיקה. אין צורך בניסיון קודם. עבודה עוצמתית דורשת אחריות: כל משתתף עובד לפי הגבולות שלו, ואפשר להאט, לעבור לנשימה טבעית, לדלג על חלק או לעצור בכל רגע.'), 'Practice body should be updated')
  assert.ok(!page.includes('אין צורך בניסיון קודם, ואפשר להשתתף בקצב שלכם, להישאר בנשימה טבעית או לעצור.'), 'Old practice body should be gone')

  // 6. Guide body (למי זה מתאים)
  assert.ok(page.includes('אם הימים שלך עמוסים וקשה לך לעבור מהם לשקט, אפשר להתחיל כאן. זו עבודת נשימה פעילה ומעמיקה, לא הרפיה, ואין צורך בניסיון קודם. לא צריך להגיע עם ציפייה להרגיש משהו מסוים.'), 'Guide body should be updated')
  assert.ok(!page.includes('אם הימים שלך עמוסים וקשה לך לעבור מהם לשקט, או אם אתה מחפש דרך מעשית להתחיל להכיר את הנשימה שלך, אפשר להתחיל כאן. לא צריך ניסיון קודם ולא צריך להגיע עם ציפייה להרגיש משהו מסוים.'), 'Old guide body should be gone')

  // 9. Details paragraph
  assert.ok(page.includes('שבעה ערבים רצופים בשיטת דממה חיה, במפגשים חיים אונליין, עם דרך להמשיך לתרגל גם למחרת.'), 'Details paragraph should be updated')
  assert.ok(!page.includes('שבעה ערבים של תרגול נשימה ושקט, עם דרך להמשיך לתרגל גם למחרת.'), 'Old details paragraph should be gone')

  // 11. Charts intro addition - removed (intro disclaimer trimmed)
  assert.ok(!page.includes('הגרפים מציגים תוצאות מצרפיות של שאלונים שמילאו המשתתפים כשהתהליך נקרא'), 'Old charts intro should be removed')
  assert.ok(!page.includes('כשהתהליך נקרא'), 'Old process reference should be removed')

  // 12. Stress chart count
  assert.ok(page.includes('7 זוגות של דירוג לפני ואחרי תרגול'), 'Stress chart count should be updated')
  assert.ok(!page.includes('סך הכול השוואות: 7'), 'Old stress chart count should be gone')
})

test('landing/site.ts has updated tagline and description', () => {
  assert.equal(landingTagline, 'כניסה לשקט דרך הנשימה')
  assert.equal(landingDescription, 'אתגר מסע בנשימה: שבעה ערבים רצופים בשיטת דממה חיה, במפגשים חיים אונליין. זו עבודת נשימה פעילה, לא הרפיה.')
  const routeSource = read('../app/(landing)/courses/masa-banishima/page.tsx')
  assert.match(routeSource, /import \{metadataForContent\} from '\.\.\/\.\.\/\.\.\/\.\.\/site\/seo'/)
  assert.match(routeSource, /const socialMetadata = metadataForContent\(/)
  const output = ts.transpileModule(routeSource, {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX}}).outputText
  const mod = {exports: {}}
  new Function('require', 'module', 'exports', output)(name => name === '../../../../site/seo' ? seo : name === '../../../../landing/site' ? landingSite : {}, mod, mod.exports)
  const {metadata} = mod.exports
  assert.deepEqual(metadata.title, {absolute: `${landingSite.landingTitle} | ${landingTagline}`})
  assert.equal(metadata.description, landingDescription)
  assert.equal(metadata.openGraph.description, landingDescription)
  assert.equal(metadata.twitter.description, landingDescription)
  assert.equal(metadata.openGraph.title, metadata.title.absolute)
  assert.equal(metadata.twitter.title, metadata.title.absolute)
  assert.equal(new URL(metadata.alternates.canonical).pathname, '/courses/masa-banishima')
  assert.equal(new URL(metadata.openGraph.images[0].url).pathname, '/courses/masa-banishima/social-card.jpg')
  assert.equal(metadata.twitter.card, 'summary_large_image')
  assert.deepEqual(metadata.robots, {index: false, follow: false})
})

test('all four Text 1 paragraphs are present verbatim in #journey', () => {
  const text1Paragraphs = [
    '<strong>דממה חיה</strong> היא שיטה של עבודת נשימה פעילה, מעמיקה, מדורגת ורציפה, שבניתי בשביל כניסה לשקט. <strong>אתגר מסע בנשימה</strong> הוא התהליך הראשון שלה: שבעה ערבים רצופים של מפגשים חיים.',
    'זו לא הרפיה. נושמים באופן פעיל ועוצמתי, בתהליך מדורג שנבנה ערב אחרי ערב, ובכל פעם נכנסים עמוק יותר. משם נכנסים לדממה, ובסוף חוזרים בהדרגה לשגרה.',
    'עבודה עוצמתית דורשת אחריות: כל משתתף עובד לפי הגבולות שלו, ואפשר להאט, לדלג על חלק או לעצור בכל רגע.',
    'למה שבעה ערבים ברצף? כי מפגש אחד לא מספיק. ראיתי שוב ושוב שהשקט שאחריו מתפוגג מהר. גם במחקרים על נשימה, ההשפעה הגופנית של תרגול אחד נמדדה בעיקר בזמן התרגול וקצת אחריו, ושינויים מחוץ לתרגול הופיעו רק אחרי תרגול חוזר, לאורך ימים ושבועות.* לכן כל ערב, שבוע שלם, נושמים עמוק ובעוצמה ונכנסים לדממה. ערב אחרי ערב, הגוף והראש לומדים להכיר את השקט.',
  ]
  for (const paragraph of text1Paragraphs) {
    assert.ok(page.includes(paragraph), `Text 1 paragraph missing: ${paragraph.slice(0, 50)}...`)
  }
})

test('approved seven-evenings paragraph replaces the old copy and has a footnote', () => {
  const paragraph = 'למה שבעה ערבים ברצף? כי מפגש אחד לא מספיק. ראיתי שוב ושוב שהשקט שאחריו מתפוגג מהר. גם במחקרים על נשימה, ההשפעה הגופנית של תרגול אחד נמדדה בעיקר בזמן התרגול וקצת אחריו, ושינויים מחוץ לתרגול הופיעו רק אחרי תרגול חוזר, לאורך ימים ושבועות.* לכן כל ערב, שבוע שלם, נושמים עמוק ובעוצמה ונכנסים לדממה. ערב אחרי ערב, הגוף והראש לומדים להכיר את השקט.'
  const footnote = '* המחקרים עוסקים בנשימה איטית ובמדיטציה, ולא בדקו את <span className="text-emphasis">דממה חיה</span> עצמה.'

  assert.ok(page.includes(paragraph), 'Approved seven-evenings paragraph should be present verbatim')
  assert.ok(page.includes(footnote), 'Approved footnote should be present verbatim')
  assert.ok(page.includes('<span className="text-emphasis">דממה חיה</span>'), 'Footnote uses the shared emphasis markup')

  assert.ok(!page.includes('אחרי הרבה תהליכים, טיפולים, קורסים ומחקר'), 'Old seven-evenings opening should be gone')
  assert.ok(!page.includes('רגיעה שאחרי מפגש חד־פעמי'), 'Old seven-evenings sentence should be gone')

  const paragraphIndex = page.indexOf(paragraph)
  const footnoteIndex = page.indexOf(footnote)
  assert.ok(paragraphIndex !== -1, 'Paragraph should be found')
  assert.ok(footnoteIndex > paragraphIndex, 'Footnote should follow the paragraph')
  assert.match(
    page.slice(paragraphIndex + paragraph.length, footnoteIndex),
    /^\s*<\/p>\s*<p className="journey-footnote">$/,
    'Footnote should be a journey-footnote paragraph immediately after the updated paragraph',
  )

  const copyStart = page.indexOf('className="journey-copy"')
  const copyEnd = page.indexOf('</div>', copyStart)
  assert.ok(paragraphIndex > copyStart && paragraphIndex < copyEnd, 'Updated paragraph should be inside journey-copy')
  assert.ok(footnoteIndex > copyStart && footnoteIndex < copyEnd, 'Footnote should be inside journey-copy')
})

test('journey footnote uses small muted styling in both themes', () => {
  assert.ok(page.includes('<p className="journey-footnote">'), 'Footnote should use dedicated journey-footnote class')
  assert.match(
    css,
    /\.journey-copy>p\.journey-footnote\{[^}]*font-size:var\(--fs-eyebrow\)[^}]*color:var\(--marketing-journey-footnote\)/,
    'Journey footnote should have small muted dark-theme styling',
  )
  assert.match(
    css,
    /\[data-light\] \.journey-copy>p\.journey-footnote\{[^}]*color:var\(--marketing-journey-footnote\)/,
    'Journey footnote should have muted light-theme color',
  )
  assert.match(tokens, /:root\{[^}]*--marketing-journey-footnote:#d8d0ee;/, 'Dark footnote token preserves its exact color')
  assert.match(tokens, /\[data-light\]\{[^}]*--marketing-journey-footnote:#544d75;/, 'Light footnote token preserves its exact color')
})

test('journey copy paragraphs are wrapped in one journey-copy div', () => {
  const wrapper = 'className="journey-copy"'
  assert.ok(page.includes(wrapper), 'journey-copy wrapper should exist')
  assert.equal(page.split(wrapper).length - 1, 1, 'journey-copy wrapper should appear exactly once')

  const journeyStart = page.indexOf('id="journey"')
  const journeyEnd = page.indexOf('</section>', journeyStart)
  const copyStart = page.indexOf(wrapper, journeyStart)
  assert.ok(copyStart !== -1 && copyStart < journeyEnd, 'journey-copy should be inside the journey section')
  assert.ok(page.indexOf('id="journey-title"', journeyStart) < copyStart, 'journey-copy should follow the heading')

  const copyEnd = page.indexOf('</div>', copyStart)
  const paragraphMarkers = [
    '<strong>דממה חיה</strong> היא שיטה',
    'זו לא הרפיה. נושמים באופן פעיל',
    'עבודה עוצמתית דורשת אחריות: כל משתתף',
    'למה שבעה ערבים ברצף?',
    '* המחקרים עוסקים בנשימה איטית ובמדיטציה, ולא בדקו את <span className="text-emphasis">דממה חיה</span> עצמה.',
    'נפגשים בכל ערב, עד שעה,',
  ]
  for (const marker of paragraphMarkers) {
    const index = page.indexOf(marker, copyStart)
    assert.ok(index !== -1 && index < copyEnd, `Paragraph should be inside journey-copy: ${marker}`)
  }
})

test('new research section has correct sentence and link', () => {
  assert.ok(page.includes('המחקרים שאספנו לא בדקו את <strong>דממה חיה</strong> עצמה, אבל הם נוגעים ברכיבים שלה.'), 'Research sentence should be present')
  assert.ok(page.includes('href="https://aharonyaircohen.github.io/breath-and-silence-site/"'), 'Research link href should be correct')
  assert.ok(page.includes('target="_blank" rel="noopener noreferrer"'), 'Research link should have correct attributes')
  assert.ok(page.includes('>לאתר המחקרים'), 'Research link text should be correct')
  // Ensure it does NOT point to /results/
  const researchSectionStart = page.indexOf('id="research"')
  const researchSectionEnd = page.indexOf('</section>', researchSectionStart)
  const researchSection = page.slice(researchSectionStart, researchSectionEnd)
  assert.ok(!researchSection.includes('/results/'), 'Research section should not link to /results/')
})

test('safety wording in landing/site.ts is unchanged', () => {
  assert.equal(
    safetyWording,
    'הנשימה בעבודה הזו חזקה, ולפעמים עולות ממנה תחושות שלא ציפית להן. זו לא עבודה לכולם, נרשמים רק אם זה מרגיש לכם נכון.'
  )
})

test('landing footer still contains exact sentence', () => {
  assert.ok(page.includes('עבודת נשימה, לא טיפול או תחליף לייעוץ מקצועי.'), 'Landing footer should have new exact sentence')
  assert.ok(!page.includes('תרגול חווייתי, לא טיפול או תחליף לייעוץ מקצועי.'), 'Landing footer should not contain old sentence')
  assert.ok(welcomePage.includes('עבודת נשימה, לא טיפול או תחליף לייעוץ מקצועי.'), 'Welcome footer should have the new exact sentence')
  assert.ok(consentPage.includes('עבודת נשימה, לא טיפול או תחליף לייעוץ מקצועי.'), 'Consent footer should have the new exact sentence')
})

test('consent page has required unchecked safety checkbox', () => {
  assert.ok(consentPage.includes('type="checkbox"'), 'Checkbox input should exist')
  assert.ok(consentPage.includes('name="safety"'), 'Checkbox should have name="safety"')
  assert.ok(consentPage.includes('required'), 'Checkbox should be required')
  // Check exact checkbox markup and that no checkbox has checked/defaultChecked
  assert.match(consentPage, /<input type="checkbox" name="safety" value="on" required \/>/, 'Safety checkbox markup should match exactly')
  assert.doesNotMatch(consentPage, /<input[^>]*type="checkbox"[^>]*\b(checked|defaultChecked)\b/, 'No checkbox should have checked or defaultChecked attribute')
  // Check that safetyWording is used as JSX expression and imported from site
  assert.ok(consentPage.includes('{safetyWording}'), 'Consent page should use {safetyWording} expression')
  assert.ok(consentPage.includes("import {") && consentPage.includes('safetyWording') && consentPage.includes("from '../../../../../landing/site'"), 'Consent page should import safetyWording from site module')
})

test('hero מה אם questions are unchanged', () => {
  assert.ok(page.includes('מה אם השקט כבר נמצא שם, מתחת לרעש?'), 'First hero question unchanged')
  assert.ok(page.includes('מה אם הנשימה היא הדרך להיכנס אליו?'), 'Second hero question unchanged')
})

test('nav labels unchanged', () => {
  // Check in LandingNav component
  assert.ok(landingNav.includes('<a href="#practice">התרגול</a>'), 'Nav link #practice label unchanged')
  assert.ok(landingNav.includes('<a href="#journey">שבעת הערבים</a>'), 'Nav link #journey label unchanged')
  assert.ok(landingNav.includes('<a href="#faq">שאלות נפוצות</a>'), 'Nav link #faq label unchanged')
})

test('CSS scroll-margin includes #research and #previous-results', () => {
  assert.match(css, /#main,#practice,#journey,#faq,#details,#intro-evening,#previous-challenge,#consent-form,#research,#previous-results\{scroll-margin-top:var\(--mast-height\)\}/)
})

test('chart numbers and measure names unchanged', () => {
  // Stress values
  assert.ok(page.includes('6.7'), 'Stress opening 6.7')
  assert.ok(page.includes('3.3'), 'Stress ending 3.3')
  // Week-after values
  assert.ok(page.includes('6.2</data>'), 'Calm opening 6.2')
  assert.ok(page.includes('8.5</data>'), 'Calm ending 8.5')
  assert.ok(page.includes('7</data>'), 'Emotional opening 7')
  assert.ok(page.includes('8.3</data>'), 'Emotional ending 8.3')
  assert.ok(page.includes('6.7</data>'), 'Sleep opening 6.7')
  assert.ok(page.includes('8</data>'), 'Sleep ending 8')
  assert.ok(page.includes('7.2</data>'), 'Body comfort opening 7.2')
  assert.ok(page.includes('8.3</data>'), 'Body comfort ending 8.3')
  assert.ok(page.includes('6.8</data>'), 'Vitality opening 6.8')
  assert.ok(page.includes('8.3</data>'), 'Vitality ending 8.3')
  assert.ok(page.includes('6.8</data>'), 'Clarity opening 6.8')
  assert.ok(page.includes('8.2</data>'), 'Clarity ending 8.2')
  assert.ok(page.includes('7</data>'), 'Breath comfort opening 7')
  assert.ok(page.includes('8.3</data>'), 'Breath comfort ending 8.3')
  assert.ok(page.includes('7</data>'), 'Concentration opening 7')
  assert.ok(page.includes('8.2</data>'), 'Concentration ending 8.2')
  assert.ok(page.includes('7.6</data>'), 'General physical opening 7.6')
  assert.ok(page.includes('7.8</data>'), 'General physical ending 7.8')
})

test('Yair note in guide section unchanged', () => {
  assert.ok(page.includes('מנחה את שבעת המפגשים'), 'Yair note should be unchanged')
})

test('registration button labels unchanged', () => {
  assert.ok(page.includes('שמרו לי מקום <span aria-hidden="true">↗</span>'), 'Registration button label unchanged')
  assert.ok(page.includes('לפרטי האתגר <span aria-hidden="true">↙</span>'), 'Details button label unchanged')
  assert.ok(consentPage.includes('המשך לתשלום <span aria-hidden="true">↗</span>'), 'Consent submit label unchanged')
})

test('shared price label is shown next to every public price CTA', () => {
  assert.equal(landingPriceLabel, '360 ₪', 'landingPriceLabel must be the approved direct signup price')
  assert.equal(journeySeedCopy.priceLabel, landingPriceLabel, 'CMS price initially matches the shared approved price')

  const saveSpot = '<a className="button primary save-spot" href="/courses/masa-banishima/consent">שמרו לי מקום <span aria-hidden="true">↗</span></a>'
  const saveSpotWithPrice = `<span className="save-spot-with-price">${saveSpot}<span className="cta-price">{landingPriceLabel}</span></span>`
  assert.equal(page.split(saveSpot).length - 1, 2, 'There should be exactly two save-spot links')
  assert.equal(
    page.split(saveSpotWithPrice).length - 1,
    2,
    'Both save-spot links should be immediately followed by the shared price label inside the wrapper',
  )

  assert.ok(
    consentPage.includes('<div className="consent-cta"><button className="button primary" type="submit">המשך לתשלום <span aria-hidden="true">↗</span></button><span className="cta-price">{landingPriceLabel}</span></div>'),
    'Consent submit button should be immediately followed by the shared price label',
  )
  assert.ok(
    consentPage.includes('landingPriceLabel') && consentPage.includes("from '../../../../../landing/site'"),
    'Consent page should import the shared price label from landing/site',
  )
})

test('signup CTA and price stay together as one layout unit', () => {
  assert.equal(page.split('<span className="save-spot-with-price">').length - 1, 2, 'Both signup CTAs should have the price wrapper')
  assert.match(
    css,
    /\.save-spot-with-price\{[^}]*display:inline-flex[^}]*flex-wrap:nowrap[^}]*align-items:center[^}]*gap:[^}]*max-width:100%[^}]*vertical-align:middle/,
    'Price wrapper should be an inline-flex unit that keeps the CTA and price together without detaching the price on narrow screens',
  )
  assert.match(css, /\.cta-price\{[^}]*white-space:nowrap/, 'Price text should not split across lines')
  assert.match(css, /\.hero-copy>\.save-spot-with-price\{margin-inline-start:0;[^}]*display:flex;[^}]*width:fit-content\}/, 'Hero margin should move to the wrapper')
  assert.match(css, /\.status>\.save-spot-with-price\{margin-block-end:1\.2rem\}/, 'Status margin should move to the wrapper')
  assert.ok(
    css.includes('.hero-copy>.save-spot-with-price{margin-inline-start:0;margin-block-start:.7rem}'),
    'Narrow-screen hero margin should move to the wrapper',
  )
  assert.doesNotMatch(css, /\.hero-copy>\.save-spot\{/, 'No stale hero direct-child save-spot rule')
  assert.doesNotMatch(css, /\.status>\.save-spot\{/, 'No stale status direct-child save-spot rule')
  assert.doesNotMatch(css, /\.status>\.cta-price\{/, 'No stale status direct-child price rule')

  assert.match(consentCss, /\.consent-cta\{display:flex;flex-wrap:wrap;align-items:center;gap:/, 'Consent CTA and price should share one wrapping flex unit')
  assert.match(consentCss, /\.cta-price\{[^}]*white-space:nowrap/, 'Consent price should stay together with its submit button')
})

test('FAQ uses the shared price label without a second hardcoded price', () => {
  assert.equal(courseDatesAnnounced, false, 'Cycle-2 dates should remain postponed by default')
  assert.ok(
    page.includes('ההרשמה פתוחה. המחיר {landingPriceLabel}. המועד החדש יפורסם בקרוב. {screeningEnabled ?')
      && page.includes(': <>לחיצה על ״שמרו לי מקום״ מובילה לאישור קצר ומשם לתשלום.</>'),
    'FAQ answer should show the postponed-date line and still interpolate the shared price label',
  )

  // The dated start-date sentence may only stay in the flag-true branch.
  const faqBranchStart = page.indexOf('{courseDatesAnnounced ?')
  const faqBranchElse = page.indexOf(' : <>', faqBranchStart)
  assert.ok(faqBranchStart !== -1 && faqBranchElse > faqBranchStart, 'FAQ should branch on courseDatesAnnounced')
  const datedFaq = 'ההרשמה פתוחה. המחיר {landingPriceLabel}, והמחזור מתחיל ביום שני 7.12 בשעה 21:00 (שעון ישראל).'
  const datedFaqIndex = page.indexOf(datedFaq)
  assert.ok(
    datedFaqIndex > faqBranchStart && datedFaqIndex < faqBranchElse,
    'Dated 7.12 FAQ sentence should appear only in the flag-true branch',
  )

  for (const source of [page, consentPage]) {
    assert.doesNotMatch(source, /520\s*₪/, 'Landing and consent source should not hardcode the 520 ₪ price')
  }
})

test('WhatsApp link and share/coupon logic unchanged', () => {
  assert.ok(page.includes('introWhatsAppUrl'), 'WhatsApp URL import used')
  assert.ok(page.includes('shareWhatsApp'), 'Share WhatsApp logic present')
})

test('literal revalidation ceiling and request-time CMS rendering are explicit', () => {
  assert.ok(page.includes("export const revalidate = 300"), 'revalidate = 300 unchanged')
  assert.ok(page.includes("export const dynamic = 'force-dynamic'"), 'dynamic = force-static unchanged')
})

test('robots meta unchanged', () => {
  assert.ok(page.includes('robots: {index: false, follow: false}'), 'robots meta unchanged')
})

test('no raw markers reach the copy in source files', () => {
  const sources = [page, landingNav, consentPage, welcomePage]
  const approvedFootnote = '* המחקרים עוסקים בנשימה איטית ובמדיטציה, ולא בדקו את <span className="text-emphasis">דממה חיה</span> עצמה.'

  for (const source of sources) {
    // Guillemets are visible copy inside the approved footnote, not leftover markers.
    const withoutApprovedFootnote = source.replace(approvedFootnote, '')

    // Strip decorative arrows inside <span aria-hidden="true"> (allowed)
    const noArrows = withoutApprovedFootnote.replace(
      /<span[^>]*aria-hidden="true"[^>]*>.*?<\/span>/gs,
      '',
    )

    // Strip HTML tags so we check bare text / copy content
    const noTags = noArrows.replace(/<[^>]*>/g, '')

    // 1. No raw '**' bold markers
    if (noTags.includes('**')) {
      throw new Error('Raw ** found in copy source')
    }

    // 2. No raw '__' emphasis markers (ignore JS identifiers/import paths;
    //    there should be none in these files)
    if (noTags.includes('__')) {
      throw new Error('Raw __ found in copy source')
    }

    // 3. No leftover « or » characters
    if (noTags.includes('«') || noTags.includes('»')) {
      throw new Error('Leftover « or » found in copy source')
    }
  }
})
