import test from 'node:test'
import assert from 'node:assert/strict'
import {Window} from 'happy-dom'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {configurationSchema} from '../waitlist/schema.ts'
import {waitlistChecks} from '../waitlist/constraints.ts'
import {renderWaitlistPage,baselinePageSource} from './helpers/waitlist-page-render.mjs'

process.env.APP_ENV='staging'
process.env.SERVER_URL='https://course-hub-private-preview.onrender.com'
process.env.WAITLIST_ORIGIN='https://course-hub-private-preview.onrender.com'
process.env.EMAIL_SENDING_ENABLED='false'
process.env.WAITLIST_ENABLED='true'
process.env.WAITLIST_RATE_SECRET='synthetic-local-rate-secret-32-characters'
process.env.WAITLIST_EXCLUDED_EMAILS='excluded@example.invalid'
const base={headline:'',shortDescription:'Approved',confirmationMessage:'Approved',wordingVersion:'v1',expectedRevision:1}

test('frozen old page/schema baselines have pinned provenance, no remote-ref dependency',()=>{
  const root=new URL('./fixtures/waitlist-no-headline-baseline/',import.meta.url)
  const provenance=JSON.parse(readFileSync(new URL('provenance.json',root),'utf8'))
  for(const [name,entry] of Object.entries(provenance.files))assert.equal(createHash('sha256').update(readFileSync(new URL(name,root))).digest('hex'),entry.sha256)
})

test('explicit empty/whitespace headline saves as empty, nonempty copy rules remain',()=>{
  for(const headline of ['','   ',' Heading '])assert.equal(configurationSchema.parse({...base,headline}).headline,headline.trim())
  for(const headline of [null,undefined,'x'.repeat(141),'unsafe\u0000','unsafe—copy'])assert.equal(configurationSchema.safeParse({...base,headline}).success,false)
  const check=waitlistChecks.find(check=>check.name==='waitlist_config_copy')
  assert.ok(readFileSync('waitlist/schema.sql','utf8').includes(check.expression))
  assert.match(check.expression,/headline\)\) BETWEEN 0 AND 140/)
})

test('actual async page: absent heading, one native context h1, no chip; selected cohort preserved',async()=>{
  for(const headline of ['', '   ', null]){
    const html=await renderWaitlistPage({headline})
    const window=new Window();window.document.body.innerHTML=html
    assert.equal(window.document.querySelectorAll('h1').length,1)
    assert.equal(window.document.querySelector('h1').className,'waitlist-context')
    assert.equal(window.document.querySelector('h1').textContent,'מסע בנשימה')
    assert.equal(window.document.querySelectorAll('.waitlist-context span').length,1)
    assert.doesNotMatch(html,/[«»]/)
    await window.happyDOM.close()
  }
  const selected=await renderWaitlistPage({selectedLabel:'Selected cohort',cohort:'selected'})
  assert.ok(selected.includes('Selected cohort'))
  const configured=await renderWaitlistPage({cohortLabel:'Configured cohort'})
  assert.ok(configured.includes('Configured cohort'))
  await assert.rejects(renderWaitlistPage({cohort:'unknown'}),/NOT_FOUND/)
})

test('actual async page markup is byte-identical to origin/develop for Water and other populated courses',async()=>{
  const source=baselinePageSource()
  for(const slug of ['mayim-marvim','chronic-dehydration','other-course'])for(const mode of ['waitlist','open','closed'])for(const cohortLabel of [null,'Configured cohort'])for(const selectedLabel of [undefined,'Selected cohort']){
    const options={slug,mode,headline:'Existing heading',cohortLabel,selectedLabel,cohort:selectedLabel?'selected':undefined}
    assert.equal(await renderWaitlistPage(options),await renderWaitlistPage({...options,source}),slug)
  }
})
