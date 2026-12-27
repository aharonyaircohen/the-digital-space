import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import ts from 'typescript'
import React, {act} from 'react'
import {Window} from 'happy-dom'

export const workspace = {
 offering: null, csrf: 'synthetic-csrf', now: '2026-12-23T00:00:00Z',
 cohorts: [{id: 8, label: 'Existing delivery', delivery_type: 'live'}],
 counts: [{status: 'waiting', count: 12}, {status: 'notified', count: 3}],
 batches: [], manualAcknowledgment: 'I approve this exact snapshot.',
}

// Exercise the real component and React hooks; replace only Payload auth and HTTP.
export async function mountConversion({user = {role: 'admin'}, response = workspace, error, request} = {}) {
 const window = new Window({url: 'http://127.0.0.1/admin/waitlist-conversion?course=8'})
 const originals = new Map()
 const calls = []
 const fetch = async (url, options) => {
  calls.push({url, options})
  if (request) return request(url, options)
  return {ok: !error, json: async () => error ? {error} : response}
 }
 for (const [key, value] of Object.entries({window, document: window.document, navigator: window.navigator,
  HTMLElement: window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true, fetch})) {
  originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
  Object.defineProperty(globalThis, key, {value, configurable: true, writable: true})
 }
 const require = createRequire(import.meta.url)
 const source = readFileSync(new URL('../../app/(payload)/admin/_components/waitlist-conversion.tsx', import.meta.url), 'utf8')
 const js = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022}}).outputText
 const compiled = {exports: {}}
 new Function('require', 'module', 'exports', js)(id => {
  if (id === '@payloadcms/ui') return {useAuth: () => ({user})}
  if (id.endsWith('.css')) return {}
  return require(id)
 }, compiled, compiled.exports)
 const root = require('react-dom/client').createRoot(window.document.body)
 await act(async () => root.render(React.createElement(compiled.exports.WaitlistConversionView)))
 return {document: window.document, calls,
  async click(name) {
   const button = [...window.document.querySelectorAll('button')].find(el => el.textContent === name)
   if (!button) throw Error('Missing button: ' + name)
   await act(async () => button.click())
  },
  async settle(work) {await act(work)},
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
