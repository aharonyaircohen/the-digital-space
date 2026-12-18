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
const output = ts.transpileModule(readFileSync(new URL('../site/article-byline.tsx',import.meta.url),'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText
new Function('require','module','exports',output)(require,mod,mod.exports)

test('byline links the existing author profile and labels the stored update timestamp', () => {
  const window = new Window()
  try {
    for (const [updatedAt,iso,display] of [
      ['2026-12-16T10:20:30.000Z','2026-12-16T10:20:30.000Z','2026-12-16'],
      ['2025-01-01T00:30:00+02:00','2024-12-31T22:30:00.000Z','2024-12-31'],
    ]) {
      window.document.body.innerHTML = renderToStaticMarkup(createElement(mod.exports.ArticleByline,{updatedAt}))
      const author = window.document.querySelector('a[rel=author]')
      assert.equal(author.textContent,'אהרון כהן')
      assert.equal(author.getAttribute('href'),'/#about')
      const time = window.document.querySelector('time')
      assert.equal(time.getAttribute('datetime'),iso)
      assert.equal(time.getAttribute('dir'),'ltr')
      assert.equal(time.textContent,display)
      assert.equal(time.parentElement.textContent,'עודכן לאחרונה: '+display)
    }
  } finally {window.happyDOM.abort()}
})

test('invalid timestamps retain author identity without inventing an update date', () => {
  for(const updatedAt of ['',undefined,'not-a-date']) {
    const html = renderToStaticMarkup(createElement(mod.exports.ArticleByline,{updatedAt}))
    assert.match(html,/אהרון כהן/)
    assert.doesNotMatch(html,/<time|Invalid Date|עודכן לאחרונה/)
  }
})
