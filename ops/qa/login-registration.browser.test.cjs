'use strict'
// Real login route/card in a loopback browser fixture. Only request cookies and
// server environment are stubbed; no Google, database, payment or mail requests.
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')

test('registration login and returning learner login remain readable in both themes and widths', {timeout: 90000}, async () => {
  const root = path.resolve(process.env.REGGATE_REPO || path.join(__dirname, '../..'))
  const seams = {name: 'login-request-fixture', setup(build) {
    build.onLoad({filter: /[\\/]login[\\/]page\.tsx$/}, args => ({loader: 'tsx', resolveDir: path.dirname(args.path), contents: fs.readFileSync(args.path, 'utf8')
      .replace("import { cookies } from 'next/headers'", 'const cookies = async () => ({get: () => undefined})')
      .replace("import { googleConfig, learnerReturn } from '../../../auth/google-config'", "import { learnerReturn } from '../../../auth/learner-return'; const googleConfig = () => ({clientSecret: 'synthetic-fixture'})")
      .replace("import { appEnvironment } from '../../../staging/environment'", "const appEnvironment = () => 'production'")
      .replace("import { googleDeniedCookie, verifyDeniedValue } from '../../../auth/google-tokens'", "const googleDeniedCookie = 'fixture'; const verifyDeniedValue = () => null")
    }))
    build.onLoad({filter: /portal-frame\.tsx$/}, args => ({loader: 'tsx', resolveDir: path.dirname(args.path), contents: fs.readFileSync(args.path, 'utf8').replace('export async function PortalFrame(', 'export function PortalFrame(')}))
  }}
  const bundle = await require('esbuild').build({absWorkingDir: root, stdin: {resolveDir: root, loader: 'tsx', contents: `
    import React from 'react'; import {createRoot} from 'react-dom/client';
    import LoginPage from './app/(learner)/login/page';
    import {LearnerTheme} from './app/(learner)/_components/learner-theme';
    (async () => { const params = Object.fromEntries(new URLSearchParams(location.search));
      const page = await LoginPage({searchParams: Promise.resolve(params)});
      createRoot(document.getElementById('root')).render(<LearnerTheme>{page}</LearnerTheme>);
    })();
  `}, bundle: true, write: false, platform: 'browser', jsx: 'automatic', plugins: [seams], alias: {
    'next/navigation': path.join(root, 'tests/next-navigation-mock.mjs'),
    'next/link': path.join(root, 'tests/next-navigation-mock.mjs'),
  }, define: {'process.env.NODE_ENV': '"test"'}, logLevel: 'silent'})
  const css = fs.readFileSync(path.join(root, 'app/tokens.css'), 'utf8')
  const server = http.createServer((req, res) => {
    if (req.url === '/fixture.js') {res.setHeader('Content-Type', 'text/javascript'); res.end(bundle.outputFiles[0].contents)}
    else if (/^\/courses\/masa-banishima\/fonts\/journey-(?:serif|sans)(?:-latin)?\.woff2$/.test(req.url)) {res.setHeader('Content-Type', 'font/woff2'); res.end(fs.readFileSync(path.join(root, 'public', req.url)))}
    else {res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(`<!doctype html><html lang="he" dir="rtl"><style>${css}</style><body><div id="root"></div><script src="/fixture.js"></script></body></html>`)}
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  let browser
  const results = []
  try {
    browser = await require('playwright').chromium.launch({headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-partial-raster']})
    const origin = `http://127.0.0.1:${server.address().port}`
    const consent = '/courses/masa-banishima/consent'
    for (const width of [390, 1280]) for (const theme of ['light', 'dark']) {
      const context = await browser.newContext({viewport: {width, height: 900}, colorScheme: theme})
      await context.route('**/*', route => new URL(route.request().url()).origin === origin && route.request().method() === 'GET' ? route.continue() : route.abort())
      await context.addInitScript(t => {document.documentElement.setAttribute('data-' + t, '')}, theme)
      const page = await context.newPage()
      for (const [name, next, registration] of [['registration', consent, true], ['unknown', '/courses/another-course/consent', true], ['regular', '/learn', false], ['plain', undefined, false], ['unsafe', '//example.invalid/courses/a/consent', false]]) {
        await page.goto(origin + '/login' + (next ? '?' + new URLSearchParams({next}) : ''))
        const card = page.locator('section[aria-labelledby="auth-card-title"]')
        await card.waitFor()
        await page.evaluate(() => document.fonts.ready)
        assert.equal(await page.evaluate(() => document.fonts.check('500 24px JourneySerif', 'הרשמה')), true)
        const label = `${name}-${width}-${theme}`
        assert.equal(await page.locator('html').getAttribute('dir'), 'rtl', label)
        assert.equal(await card.locator('ol').count(), Number(registration), label)
        assert.equal(await card.locator('[aria-current="step"]').count(), Number(registration), label)
        const title = await card.locator('h1').textContent()
        assert.equal(title, name === 'registration' ? 'הרשמה ל־מסע בנשימה' : registration ? 'הרשמה לקורס' : 'כניסה ללימוד', label)
        const text = await card.textContent()
        assert.equal(text.includes('החשבון שאליו נשלחה ההזמנה לקורס'), !registration, label)
        if (registration) for (const step of ['1. כניסה', '2. אישור והסכמה', '3. תשלום']) assert.ok(text.includes(step), label)
        const target = registration ? next : '/learn'
        assert.equal(await card.locator('form').getAttribute('action'), '/auth/google/attempt?next=' + encodeURIComponent(target), label)
        const state = await card.evaluate(element => {
          const targets = [...element.querySelectorAll('a,button')].map(e => e.getBoundingClientRect()).every(r => r.height >= 44 && r.width >= 44)
          const body = document.documentElement
          const background = getComputedStyle(element).backgroundColor
          const rgb = value => value.match(/[\d.]+/g).slice(0, 3).map(Number)
          const lum = value => rgb(value).map(v => {v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4}).reduce((a,v,i) => a + v * [0.2126,0.7152,0.0722][i], 0)
          const bg = lum(background)
          const contrast = [...element.querySelectorAll('h1,header p,li')].map(e => {const fg = lum(getComputedStyle(e).color); return (Math.max(fg,bg)+0.05)/(Math.min(fg,bg)+0.05)})
          return {targets, overflow: body.scrollWidth > body.clientWidth, contrast}
        })
        assert.equal(state.targets, true, label + ' 44px targets')
        assert.equal(state.overflow, false, label + ' overflow')
        assert.ok(state.contrast.every(ratio => ratio >= 4.5), label + ' text contrast')
        if (process.env.REGGATE_SHOTS && ['registration', 'plain'].includes(name)) {
          fs.mkdirSync(process.env.REGGATE_SHOTS, {recursive: true})
          await page.screenshot({path: path.join(process.env.REGGATE_SHOTS, `${label}.png`), fullPage: true})
        }
        results.push({name, width, theme, ...state})
      }
      await context.close()
    }
    if (process.env.REGGATE_RESULTS) fs.writeFileSync(process.env.REGGATE_RESULTS, JSON.stringify(results, null, 2) + '\n')
  } finally {await browser?.close(); await new Promise(resolve => server.close(resolve))}
})
