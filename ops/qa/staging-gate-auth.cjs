'use strict'
/* eslint-disable @typescript-eslint/no-require-imports */
// QA client for staging/gate/{handler,config,response}.ts. No runtime policy changes.
const ORIGIN = require('./google-registration.cjs').QA_ORIGIN
const LOGIN = '/_staging-gate/login'
const SESSION = '__Host-staging-gate'
const CSRF = '__Host-staging-gate-csrf'
const MAX = 65536
const fail = () => { throw Error('staging-gate-refused') }
const token = value => typeof value === 'string' && value.length <= 2048 && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value)
function passwordValid(value) { return typeof value === 'string' && Buffer.byteLength(value) > 0 && Buffer.byteLength(value) <= 1024 }
function formURL(next) {
  if (!['/courses/chronic-dehydration-1', '/admin/api/users/login'].includes(next)) fail()
  return ORIGIN + LOGIN + '?' + new URLSearchParams({next})
}
function headersList(headers) {
  return Array.isArray(headers) ? headers : [...headers].map(([name, value]) => ({name, value}))
}
function header(headers, name) {
  const values = headersList(headers).filter(h => h.name.toLowerCase() === name)
  return values.length === 1 ? values[0].value : null
}
function gateCookies(headers, phase) {
  const rows = headersList(headers).filter(h => h.name.toLowerCase() === 'set-cookie').flatMap(h => h.value.split('\n'))
  const expected = phase === 'form' ? [CSRF] : [SESSION, CSRF]
  if (rows.length !== expected.length) fail()
  const cookies = new Map()
  for (const raw of rows) {
    const match = /^([^=;]+)=([^;]*); Path=\/; Max-Age=(\d+); HttpOnly; Secure; SameSite=Lax$/.exec(raw)
    if (!match || !expected.includes(match[1]) || cookies.has(match[1])) fail()
    const [, name, value, age] = match
    if (name === SESSION ? !token(value) || age !== '43200' : phase === 'form' ? !token(value) || age !== '600' : value !== '' || age !== '0') fail()
    cookies.set(name, value)
  }
  return cookies
}
function validateLogin(status, headers, next) {
  formURL(next)
  if (status !== 303 || header(headers, 'location') !== next) fail()
  return gateCookies(headers, 'login').get(SESSION)
}
// Deliberately accept only the released inert form, not arbitrary HTML forms.
function parseForm(html, next, csrf) {
  if (Buffer.byteLength(html) > MAX || !token(csrf)) fail()
  const forms = [...html.matchAll(/<form\b[^>]*>([\s\S]*?)<\/form>/gi)]
  if (forms.length !== 1 || forms[0][0].split('>')[0] !== '<form action="' + LOGIN + '" method="post"') fail()
  const inputs = [...forms[0][1].matchAll(/<input\b[^>]*>/gi)].map(m => m[0])
  if (inputs.length !== 3 || inputs[0] !== `<input type="hidden" name="csrf" value="${csrf}">`
    || inputs[1] !== `<input type="hidden" name="next" value="${next}">`
    || inputs[2] !== '<input id="gate-password" name="password" type="password" autocomplete="current-password" required maxlength="1024">') fail()
  if (/<script\b|<base\b|\bon\w+\s*=|formaction\s*=|formenctype\s*=/i.test(html)) fail()
}
function formBody(password, csrf, next) {
  if (!passwordValid(password) || !token(csrf)) fail()
  formURL(next)
  const body = new URLSearchParams({csrf, next, password}).toString()
  if (Buffer.byteLength(body) > 4096) fail()
  return body
}
function createGateClient(fetchImpl, env) {
  let session, pending
  async function authenticate() {
    if (!passwordValid(env.STAGING_GATE_PASSWORD)) fail()
    const next = '/admin/api/users/login'
    const form = await fetchImpl(new URL(formURL(next)), {method: 'GET', headers: {Accept: 'text/html'}, redirect: 'manual', signal: AbortSignal.timeout(15000)})
    if (form.status !== 401 || !/^text\/html\b/.test(form.headers.get('content-type') || '')) fail()
    const headers = [...form.headers].filter(([key]) => key !== 'set-cookie').map(([name, value]) => ({name, value}))
    for (const value of form.headers.getSetCookie()) headers.push({name: 'set-cookie', value})
    const csrf = gateCookies(headers, 'form').get(CSRF)
    parseForm(await form.text(), next, csrf)
    const response = await fetchImpl(new URL(ORIGIN + LOGIN), {method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(15000),
      headers: {Origin: ORIGIN, 'Content-Type': 'application/x-www-form-urlencoded', Cookie: `${CSRF}=${csrf}`},
      body: formBody(env.STAGING_GATE_PASSWORD, csrf, next)})
    const resultHeaders = [{name: 'location', value: response.headers.get('location')}]
    for (const value of response.headers.getSetCookie()) resultHeaders.push({name: 'set-cookie', value})
    session = validateLogin(response.status, resultHeaders, next)
  }
  return async headers => {
    try {
      if (env.STAGING_GATE_PASSWORD !== undefined || env.STAGING_GATE_ENABLED === '1') {
        pending ||= authenticate()
        await pending
      }
      const result = new Headers(headers)
      if (session) result.set('Cookie', `${result.get('Cookie') ? result.get('Cookie') + '; ' : ''}${SESSION}=${session}`)
      return result
    } catch { fail() } // Never propagate fetch errors containing credentials/cookies.
  }
}
module.exports = {ORIGIN, LOGIN, SESSION, CSRF, passwordValid, formURL, header, gateCookies, validateLogin, parseForm, formBody, createGateClient}
