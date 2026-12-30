import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import ts from 'typescript'
import React, {act} from 'react'
import {Window} from 'happy-dom'

export const closingReason = 'שאלון הסיום אינו פעיל; המייל מוחזק עד להפעלתו.'
export function previewResponse(overrides = {}) {
  return {status: 200, courseId: 42, courseTitle: 'QA KOD-147', source: 'cms', origin: 'https://example.invalid',
    previews: [{key: 'closing-survey', title: 'QA closing survey', trigger: 'scheduled', sendAt: null,
      origin: 'https://example.invalid', subject: 'QA', from: {name: 'QA', email: 'qa@example.invalid'},
      replyTo: null, ctaUrl: null, unsubscribeUrl: 'https://example.invalid/never', html: '<p>QA</p>', text: 'QA',
      delivery: 'held', heldReason: closingReason, ...overrides}]}
}

// Real React hooks, events and DOM. Only Next/Payload boundaries are replaced.
export async function mountCourseEmailPreview({sourceUrl, user = {role: 'admin', disabled: false}, response = previewResponse(), reject = false, ok = true} = {}) {
  const window = new Window()
  const originals = new Map()
  for (const [key, value] of Object.entries({window, document: window.document, navigator: window.navigator,
    HTMLElement: window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true})) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, {value, configurable: true, writable: true})
  }
  const calls = []
  originals.set('fetch', Object.getOwnPropertyDescriptor(globalThis, 'fetch'))
  globalThis.fetch = async (url, options) => {
    calls.push({url, options})
    if (reject) throw Error('synthetic failure')
    return {ok, json: async () => response}
  }
  const require = createRequire(import.meta.url)
  const source = readFileSync(sourceUrl || process.env.PREVIEW_SOURCE || new URL('../../app/(payload)/admin/_components/course-email-preview.tsx', import.meta.url), 'utf8')
  const js = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022}}).outputText
  const compiled = {exports: {}}
  new Function('require', 'module', 'exports', js)(id => {
    if (id === './masa-email-gate') {
      const child = {exports: {}}
      const childSource = readFileSync(new URL('../../app/(payload)/admin/_components/masa-email-gate.tsx', import.meta.url), 'utf8')
      const childJs = ts.transpileModule(childSource, {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022}}).outputText
      new Function('require', 'module', 'exports', childJs)(id => {
        if(id==='./masa-journey'){
          const journey={exports:{}}
          const journeySource=readFileSync(new URL('../../app/(payload)/admin/_components/masa-journey.tsx',import.meta.url),'utf8')
          const journeyJs=ts.transpileModule(journeySource,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText
          new Function('require','module','exports',journeyJs)(require,journey,journey.exports)
          return journey.exports
        }
        return require(id)
      }, child, child.exports)
      return child.exports
    }
    if (id === '@payloadcms/ui') return {useAuth: () => ({user})}
    if (id === 'next/link') return {default: ({children, ...props}) => React.createElement('a', props, children)}
    return require(id)
  }, compiled, compiled.exports)
  const {createRoot} = require('react-dom/client')
  const root = createRoot(window.document.body)
  await act(async () => root.render(React.createElement(compiled.exports.CourseEmailPreviewView)))
  return {document: window.document, calls,
    async submit() {
      await act(async () => window.document.querySelector('form').dispatchEvent(new window.Event('submit', {bubbles: true, cancelable: true})))
      const details = window.document.querySelector('details')
      if (details) details.open = true
    },
    async close() {
      await act(async () => root.unmount())
      await window.happyDOM.abort()
      for (const [key, descriptor] of originals) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else Reflect.deleteProperty(globalThis, key)
      }
    },
  }
}
