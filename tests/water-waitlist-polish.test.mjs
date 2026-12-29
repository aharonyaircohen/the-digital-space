import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {chronicDehydrationCopy as copy} from '../site/chronic-dehydration-draft-copy.ts'
import {waterWaitlistProfile} from '../waitlist/course-profile.ts'
const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')
test('approved card description and unchanged waitlist copy', () => {
 assert.equal(copy['card.description'], 'עשרה פרקים על התייבשות כרונית בשגרה, על צמא שקט ועל ההבדל בין לשתות מים לבין רוויה של הגוף.')
 assert.equal(copy['waitlist.description'], 'מיני-קורס מוקלט של עשרה חלקים על איכות מי השתייה ועל סינון בבית, עם כלים להחלטה עצמאית על המים ששותים. אפשר להשאיר שם ומייל ולקבל עדכון כשההרשמה נפתחת.')
})
test('water presentation remains gated to staging and exact slug', t => {
 const saved = {...process.env}
 t.after(() => {process.env = saved})
 Object.assign(process.env,{APP_ENV:'staging',SERVER_URL:'https://staging.example.invalid'})
 delete process.env.NEXT_PUBLIC_SERVER_URL
 assert.ok(waterWaitlistProfile('mayim-marvim'))
 assert.equal(waterWaitlistProfile('other'),undefined)
 process.env.APP_ENV='production'
 assert.equal(waterWaitlistProfile('mayim-marvim'),undefined)
})
test('confirmation keeps semantic focus and profile-only presentation', () => {
 const form = read('app/(landing)/courses/[slug]/waitlist/waitlist-form.tsx')
 assert.match(form, /<h2 ref={heading} tabIndex={-1}><EmphasisText text={confirmation}\/><\/h2>/)
 assert.match(form, /profile && description/)
 const css = read('app/(landing)/courses/[slug]/waitlist/waitlist.css')
 assert.match(css, /\.waitlist-card--water h2 { font-size: 1.125rem; line-height: 1.75/)
 assert.match(css, /\.waitlist-card--water .waitlist-headline-tail { white-space: nowrap/)
})
