import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {systemViewModel, inlineParts, componentFromSource, safeComponentImage, parseManual} from '../content/manual-system.ts'
import {breadcrumbParent} from '../app/(learner)/_components/breadcrumb-parent.ts'
const article = JSON.parse(readFileSync(new URL('../content/manual-ro-vortex.json', import.meta.url))).markdown

test('structured model preserves every source span and exact inline URL in order', () => {
  const m = systemViewModel(article)
  assert.equal(m.kind,'structured')
  assert.equal(m.components.length,7); assert.equal(m.steps.length,4)
  const reconstructed = [m.title, m.intro, ...m.sections.flatMap(section => [section.heading,
    ...section.blocks.flatMap(block => block.items)])]
  for (const component of m.components) assert.equal(`[${component.name}](${component.href})${component.description}${component.specs.join('')}`, component.source)
  assert.deepEqual(reconstructed,m.blocks.flatMap(b=>b.items))
  const tokens = items => items.flatMap(inlineParts)
  assert.deepEqual(tokens(reconstructed),tokens(m.blocks.flatMap(b=>b.items)))
  assert.equal(tokens(reconstructed).filter(p=>p.href).length,12)
  for (const fact of ['5L.', 'MS3000, צבע BW, תקע EU.', 'ID 8mm x OD 10mm.', 'ברירת מחדל 1 מטר.', 'נדרשים 2.', '0.5 מיקרון', 'A 12mm (XY-1016).', 'Plug Type: White EU.']) {
    assert.ok(m.components.some(c=>(c.description+c.specs.join('')).includes(fact)),fact)
  }
  assert.ok(m.components.every(c=>!c.image))
})
test('components 3 and 6 retain the approved tube dimensions and gasket order code', () => {
  const components = systemViewModel(article).components
  const tube = components[2]
  const gasket = components[5]
  assert.equal(tube.name, 'צינור חיבור')
  assert.ok(tube.source.includes('קוטר חיצוני 10 מ"מ, פנימי 8 מ"מ. להזמנה: ID 8mm x OD 10mm.'))
  assert.equal(gasket.name, 'אטם סיליקון')
  assert.ok(gasket.source.includes('נדרשים 2. להזמנה: A 12mm (XY-1016).'))
})
test('unsupported structures preserve all original blocks rather than infer sections', () => {
  for (const changed of [article+'\n## Unknown\n\nUnknown paragraph', article.replace('## הרכיבים','## Something else'),
    article.replace('## הרכיבים','## הרכבה'),article.replace('## הרכבה','## הרכיבים'),
    article.replace('## הרכבה\n\n',''), '# Future\n\nText\n\n1. A\n2. B',
    article.replace('1. [מיכל אגירה]', '1. מיכל אגירה')]) {
    const model = systemViewModel(changed)
    assert.equal(model.kind,'generic')
    assert.deepEqual(model.blocks.flatMap(b=>b.items), changed.trim().split(/\n+/).map(s=>s.replace(/^#{1,2} |^- |^\d+\. /g,'')))
  }
})
test('future supported guides derive counts and change scoped identities', () => {
  const m = systemViewModel(article)
  const shorter = article.replace(/\n7\. \[תחנת טעינה\][^\n]+/,'').replace(/\n4\. מחברים את הוורטקס[^\n]+/,'')
  const future = systemViewModel(shorter)
  assert.equal(future.kind,'structured'); assert.equal(future.components.length,6); assert.equal(future.steps.length,3)
  assert.notEqual(future.revision,m.revision)
  assert.equal(future.components[0].id,m.components[0].id)
  const c = componentFromSource('[Part](https://example.invalid): unusual specifications, all retained.')
  assert.equal(c.description,': unusual specifications, all retained.'); assert.deepEqual(c.specs,[])
})
test('component media allows explicit paths and HTTPS, rejects unsafe or ambiguous URLs', () => {
  for (const src of ['/media/verified.png','https://verified.example/image.webp?size=48']) assert.equal(safeComponentImage(src),src)
  for (const src of [undefined,'','//evil.test/x','/\\evil.test/x','http://example.test/x','data:image/png;base64,AA','javascript:alert(1)','https://user:pass@example.test/x','https://example.test:444/x','/x\ny']) assert.equal(safeComponentImage(src),undefined)
})
test('every system detail gets the existing nearest-parent label without a menu dependency', () => {
  for(const path of ['/systems/manual-ro-vortex','/systems/future/']) assert.deepEqual(breadcrumbParent(path,[]),{href:'/systems',label:'מערכות ומדריכים'})
})

test('malformed list continuations are retained intact, never sliced as new items', () => {
  for(const source of ['- First\ncontinuation without marker','1. First\ncontinuation without marker']) {
    assert.deepEqual(parseManual(source),[{kind:'paragraph',items:[source]}])
  }
})
