import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import ts from 'typescript'
import {homeHeroForViewer} from '../site/home.ts'
import {learningArea, isSignedInLearner} from '../site/learning-area.ts'

const hero = {type:'hero', primaryHref:'/courses', primaryLabel:'הקורסים במרחב', secondaryHref:'#explore', secondaryLabel:'Explore'}
test('home guests keep exact CMS actions; enabled learners get shared learning action and secondary catalogue', () => {
  assert.equal(homeHeroForViewer(hero, false), hero)
  const before = structuredClone(hero)
  assert.deepEqual(homeHeroForViewer(hero, true), {...hero, primaryHref:learningArea.href, primaryLabel:learningArea.label, secondaryHref:hero.primaryHref, secondaryLabel:hero.primaryLabel})
  assert.deepEqual(hero, before, 'CMS data is never mutated')
  const other = {...hero, type:'richText'}
  assert.equal(homeHeroForViewer(other, true), other)
  for (const user of [null, undefined, {role:'admin'}, {role:'learner',disabled:true}]) assert.equal(isSignedInLearner(user), false)
  assert.equal(isSignedInLearner({role:'learner',disabled:false}), true)
})

test('real home route reads optional authentication without redirecting guests', async () => {
  const require = createRequire(import.meta.url)
  let user
  const output = ts.transpileModule(readFileSync(new URL('../app/(learner)/page.tsx', import.meta.url), 'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText
  const mod = {exports:{}}
  const load = path => path.includes('learner-data') ? {readLearnerAuth:async()=>({user})}
    : path.includes('learning-area') ? {isSignedInLearner}
    : path.includes('renderer') ? {ContentPage:()=>null}
    : path.includes('seo') ? {pageMetadata:()=>({})} : require(path)
  new Function('require','module','exports',output)(load,mod,mod.exports)
  for (user of [null, {role:'learner'}, {role:'learner',disabled:true}, {role:'admin'}]) {
    const element = await mod.exports.default({searchParams:Promise.resolve({})})
    assert.equal(element.props.signedIn, isSignedInLearner(user))
    assert.equal(element.props.path, '/')
  }
})
