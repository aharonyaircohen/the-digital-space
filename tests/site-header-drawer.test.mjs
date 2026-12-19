import assert from 'node:assert/strict'
import {mkdtemp} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import test from 'node:test'
import {createRequire} from 'node:module'
import {Window} from 'happy-dom'
const require = createRequire(import.meta.url)
const root = new URL('../', import.meta.url).pathname
const out = await mkdtemp(join(tmpdir(), 'site-header-drawer-'))
await require('esbuild').build({absWorkingDir: root, entryPoints: ['tests/site-header-drawer-fixture.tsx'], outfile: join(out,'fixture.mjs'), bundle:true, format:'esm', platform:'browser', jsx:'automatic', alias:{'next/navigation':join(root,'tests/next-navigation-mock.mjs'),'next/link':join(root,'tests/next-navigation-mock.mjs')}, define:{'process.env.NODE_ENV':'"test"'},logLevel:'silent'})
async function waitFor(predicate) {
  for(let i=0;i<100;i++){if(predicate())return;await new Promise(r=>setTimeout(r,20))}
  assert.fail('component state did not settle')
}
async function setup(signedIn, user, pathname='/learn/5/12') {
  const window = new Window({url:'https://test.example.invalid',width:390,height:844})
  const {document}=window
  document.documentElement.dir='rtl'
  for(const key of ['window','document','HTMLElement','HTMLButtonElement','HTMLInputElement','Node','Element','Document','DocumentFragment','CSSStyleSheet'])Object.defineProperty(globalThis,key,{configurable:true,writable:true,value:key==='window'?window:key==='document'?document:window[key]})
  globalThis.getComputedStyle=window.getComputedStyle.bind(window)
  globalThis.requestAnimationFrame=cb=>window.setTimeout(cb,0)
  globalThis.cancelAnimationFrame=id=>window.clearTimeout(id)
  globalThis.__U2_PATHNAME=pathname
  const fixture=await import(pathToFileURL(join(out,'fixture.mjs')).href)
  const node=document.createElement('div');document.body.append(node)
  fixture.mount(node,signedIn,user)
  await waitFor(()=>document.getElementById('learner-mobile-nav-trigger'))
  document.getElementById('learner-mobile-nav-trigger').click()
  await waitFor(()=>document.getElementById('learner-mobile-nav'))
  return {document,async close(){fixture.unmount();window.close();delete globalThis.__U2_PATHNAME}}
}
test('shared header renders profile values as text, isolates email and marks only the current course',async()=>{
  const profile={name:'<img src=x onerror=alert(1)>',email:'learner@example.com'}
  const view=await setup(true,profile)
  try{
    const panel=view.document.getElementById('learner-mobile-nav')
    const identity=panel.querySelector('[data-drawer-profile]')
    assert.ok(identity.textContent.includes(profile.name))
    assert.equal(identity.querySelector('img'),null)
    assert.equal(identity.querySelector('[dir="ltr"]').textContent,profile.email)
    assert.deepEqual([...panel.querySelectorAll('[aria-current="page"]')].map(n=>n.getAttribute('href')),['/learn/5'])
    assert.ok(panel.querySelector('a[href="/account"]'))
    assert.ok([...panel.querySelectorAll('button')].some(n=>n.textContent==='יציאה'))
    assert.equal(panel.querySelector('[data-drawer-auth]'),null)
  }finally{await view.close()}
})
test('shared header uses trimmed email identity fallback and handles absent profile',async()=>{
  for(const [user,expected] of [[{name:' ',email:' learner@example.com '},'learner'],[{},'החשבון שלי']]){
    const view=await setup(true,user)
    try{assert.ok(view.document.querySelector('[data-drawer-profile]').textContent.includes(expected))}finally{await view.close()}
  }
})
test('guest drawer offers existing login and registration routes, preview, and independent theme section',async()=>{
  const view=await setup(false,{name:'<private>',email:'learner@example.com'},'/courses/masa-banishima')
  try{
    const panel=view.document.getElementById('learner-mobile-nav')
    assert.equal(panel.querySelector('[data-drawer-profile]'),null)
    assert.equal(panel.querySelector('a[href="/account"]'),null)
    assert.ok(panel.querySelector('[data-drawer-auth] a[href="/login?next=%2Flearn"]'))
    assert.equal(panel.querySelector('[data-drawer-auth] a:last-child').getAttribute('href'),'/courses/masa-banishima')
    assert.ok(panel.querySelector('a[href="/learn/preview"]'))
    assert.equal(panel.querySelector('[aria-current="page"]').getAttribute('href'),'/courses/masa-banishima')
    const group=panel.querySelector('[role="radiogroup"]')
    assert.equal(group.closest('section').getAttribute('aria-labelledby'),'site-drawer-theme-title')
    assert.equal(group.querySelectorAll('[role="radio"]').length,3)
    assert.equal(group.querySelectorAll('[tabindex="0"]').length,1)
  }finally{await view.close()}
})

test('drawer close action keeps its accessible name without a tooltip on focus or hover',async()=>{
  const view=await setup(false,{})
  try{
    const close=view.document.querySelector('#learner-mobile-nav button[aria-label="סגירת תפריט"]')
    assert.ok(close)
    assert.equal(close.hasAttribute('title'),false)
    assert.equal(close.hasAttribute('data-mui-internal-clone-element'),false)
    close.focus()
    close.dispatchEvent(new window.MouseEvent('mouseover',{bubbles:true}))
    await new Promise(resolve=>setTimeout(resolve,200))
    assert.equal(view.document.querySelector('[role="tooltip"]'),null)
    close.click()
    await waitFor(()=>!view.document.getElementById('learner-mobile-nav'))
  }finally{await view.close()}
})
