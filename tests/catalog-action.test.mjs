import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {readFileSync} from 'node:fs'
import ts from 'typescript'
import {renderToStaticMarkup} from 'react-dom/server'
import {createElement} from 'react'
import {Window} from 'happy-dom'

const require = createRequire(import.meta.url)
const mod = {exports:{}}
const output = ts.transpileModule(readFileSync(new URL('../site/catalog-action.tsx',import.meta.url),'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText
new Function('require','module','exports',output)(path => path === './link-policy' ? require('../site/link-policy.ts') : require(path),mod,mod.exports)

test('upcoming update action is secondary with an associated no-date note; open registration remains primary', () => {
  const window = new Window()
  try {
    for (const upcoming of [true,false]) {
      window.document.body.innerHTML = renderToStaticMarkup(createElement(mod.exports.CatalogAction,{href:'/water#water-updates',label:'לעדכון כשהקורס ייפתח',upcoming}))
      const a = window.document.querySelector('a')
      assert.equal(a.getAttribute('href'),'/water#water-updates')
      assert.equal(a.classList.contains('site-button-secondary'),upcoming)
      assert.equal(a.textContent,'לעדכון כשהקורס ייפתח↗')
      assert.equal(window.document.querySelectorAll('small').length,upcoming?1:0)
      if(upcoming)assert.equal(window.document.getElementById(a.getAttribute('aria-describedby')).textContent,'עדיין לא נקבע מועד')
      else assert.equal(a.hasAttribute('aria-describedby'),false)
    }
  } finally {window.happyDOM.abort()}
})

test('repeated upcoming actions have distinct note associations', () => {
  const window = new Window()
  try {
    window.document.body.innerHTML = renderToStaticMarkup(createElement('div',null,...[1,2].map(n=>createElement(mod.exports.CatalogAction,{key:n,href:'/water',label:'לעדכון כשהקורס ייפתח',upcoming:true}))))
    const ids = [...window.document.querySelectorAll('a')].map(a=>a.getAttribute('aria-describedby'))
    assert.equal(new Set(ids).size,2)
    for(const id of ids)assert.equal(window.document.getElementById(id).textContent,mod.exports.courseDatePending)
  } finally {window.happyDOM.abort()}
})

test('free-registration action omits pending note and dangling description while other upcoming cards retain it',()=>{
 const window=new Window()
 try {
  window.document.body.innerHTML=renderToStaticMarkup(createElement(mod.exports.CatalogAction,{href:'/courses/configured/waitlist',label:'Register',upcoming:true,showPendingDate:false}))
  assert.equal(window.document.querySelectorAll('small').length,0)
  assert.equal(window.document.querySelector('a').hasAttribute('aria-describedby'),false)
  assert.equal(window.document.body.textContent.includes(mod.exports.courseDatePending),false)
 } finally {window.happyDOM.abort()}
})
