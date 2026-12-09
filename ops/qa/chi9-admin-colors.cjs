'use strict'
const sanitizer = require('./log-sanitizer.cjs')
if (require.main === module && sanitizer.launchCaptured(__filename)) return
const { safeConsole: console } = sanitizer
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { execFileSync } = require('node:child_process')
const { build } = require('esbuild')
const { chromium } = require('/srv/ops/qa/node_modules/playwright')
const { chromiumLaunchOptions } = require('./browser-launch.cjs')
const spec = require('./chi9-admin-fixture.cjs')
const [repo, baseline, output] = process.argv.slice(2)
if (![repo, baseline, output].every(Boolean))
  throw Error('Expected repo, baseline source directory, output directory')
const baseSHA = '3c86fa06c02b48e07aede2084598e2bdc5b3c9a1'
const hash = (data) => createHash('sha256').update(data).digest('hex')
async function bundle(state) {
  const result = await build({
    stdin: { contents: spec.entry, resolveDir: repo, loader: 'tsx' },
    bundle: true,
    platform: 'browser',
    format: 'iife',
    jsx: 'automatic',
    write: false,
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [
      {
        name: 'offline-admin',
        setup(builder) {
          builder.onResolve({ filter: /.*/ }, (args) =>
            Object.hasOwn(spec.mocks, args.path)
              ? { path: args.path, namespace: 'mock' }
              : undefined,
          )
          builder.onLoad({ filter: /.*/, namespace: 'mock' }, (args) => ({
            contents: spec.mocks[args.path],
            loader: 'tsx',
            resolveDir: repo,
          }))
          builder.onLoad({ filter: /\.[jt]sx?$/ }, (args) => {
            const relative = path.relative(repo, args.path)
            if (state !== 'base' || !spec.files.includes(relative)) return undefined
            return {
              contents: fs.readFileSync(path.join(baseline, relative), 'utf8'),
              loader: 'tsx',
              resolveDir: path.dirname(args.path),
            }
          })
        },
      },
    ],
  })
  return result.outputFiles[0].text
}
async function snapshot(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('body *')]
      .filter((el) => !['STYLE', 'SCRIPT'].includes(el.tagName))
      .flatMap((el) =>
        ['', '::before', '::after'].map((pseudo) => {
          const style = getComputedStyle(el, pseudo || null),
            rect = el.getBoundingClientRect()
          return {
            tag: el.tagName,
            pseudo,
            colors: Object.fromEntries(
              [
                'color',
                'backgroundColor',
                'backgroundImage',
                'borderTopColor',
                'borderBottomColor',
                'borderLeftColor',
                'borderRightColor',
                'outlineColor',
                'boxShadow',
                'opacity',
                'colorScheme',
              ].map((key) => [key, style[key]]),
            ),
            rect: [rect.x, rect.y, rect.width, rect.height],
            disabled: el.disabled || false,
          }
        }),
      ),
  )
}
async function settle(page) {
  await page.evaluate(() => document.fonts.ready)
  await page.waitForFunction(
    () => window.qa && document.querySelector('[data-fixture="heartbeat"] [role="alert"]'),
  )
}
async function main() {
  fs.mkdirSync(output, { recursive: true })
  // Refuse a mislabeled baseline; the comparison must use the authorized base.
  const baselineHashes = Object.fromEntries(
    spec.files.map((file) => {
      const bytes = fs.readFileSync(path.join(baseline, file))
      const reference = execFileSync('git', ['show', `${baseSHA}:${file}`], { cwd: repo })
      assert.equal(hash(bytes), hash(reference), `base source mismatch: ${file}`)
      return [file, hash(bytes)]
    }),
  )
  const scripts = await Promise.all(['base', 'migrated'].map(bundle))
  const payloadCSS = fs.readFileSync(
    require.resolve('@payloadcms/next/css', { paths: [repo] }),
    'utf8',
  )
  const tokenCSS = fs.readFileSync(
    path.join(repo, 'app/(payload)/admin/admin-color-tokens.css'),
    'utf8',
  )
  const browser = await chromium.launch(chromiumLaunchOptions())
  const results = []
  try {
    for (const width of [390, 1280])
      for (const theme of ['light', 'dark']) {
        const records = []
        for (const [index, script] of scripts.entries()) {
          const context = await browser.newContext({
            viewport: { width, height: 844 },
            colorScheme: theme,
            reducedMotion: 'reduce',
            locale: 'he-IL',
            timezoneId: 'UTC',
          })
          const failures = [],
            requests = []
          try {
            await context.route('**/*', (route) => {
              requests.push(route.request().url())
              return route.abort()
            })
            const page = await context.newPage()
            page.on('pageerror', (error) => failures.push(error.message))
            page.on('console', (message) => {
              if (message.type() === 'error') failures.push(message.text())
            })
            await page.setContent(
              `<!doctype html><html dir="rtl" data-theme="${theme}"><head><meta charset="utf-8"><style>${payloadCSS}\n${index ? tokenCSS : ''}\n*,*::before,*::after{transition:none!important;animation:none!important}</style></head><body><div id="fixture"></div></body></html>`,
            )
            await page.addScriptTag({ content: script })
            await settle(page)
            const states = []
            async function capture(name) {
              // srcDoc documents load independently of the React tree. Capture the
              // settled actual previews rather than an intermediate empty frame.
              for (const element of await page.locator('iframe').elementHandles()) {
                const frame = await element.contentFrame()
                assert.ok(frame, 'preview frame is attached')
                await frame.waitForFunction(
                  () =>
                    location.href === 'about:srcdoc' &&
                    document.readyState === 'complete' &&
                    document.body,
                )
                await frame.evaluate(() => document.fonts.ready)
              }
              await page.mouse.move(0, 0)
              const computed = await snapshot(page)
              const png = await page.screenshot({
                path: path.join(
                  output,
                  `${index ? 'migrated' : 'base'}-${width}-${theme}-${name}.png`,
                ),
                fullPage: true,
                animations: 'disabled',
              })
              sanitizer.writeTextFile(
                path.join(output, `${index ? 'migrated' : 'base'}-${width}-${theme}-${name}.json`),
                JSON.stringify(computed, null, 2),
              )
              states.push({ name, computed, png: hash(png) })
            }
            // Initial state includes disabled copy/date/send controls, both warning roles,
            // content errors, unsaved muted copy, heartbeat alert and mobile table borders.
            assert.ok(await page.locator(':disabled').count())
            await capture('initial')
            await page.locator('[data-fixture="course"] button').click()
            const details = page.locator('[data-fixture="course"] details')
            await details.waitFor()
            await details.locator('summary').focus()
            await page.keyboard.press('Enter')
            assert.equal(await details.getAttribute('open'), '')
            await page.locator('[data-fixture="copy"] select').focus()
            await page
              .locator('[data-fixture="copy"] select option[value="2"]')
              .waitFor({ state: 'attached' })
            await page.locator('[data-fixture="copy"] select').selectOption('2')
            await page.getByRole('spinbutton', { name: 'הזזה בימים', exact: true }).fill('1')
            await page
              .locator('[data-fixture="copy"]')
              .getByRole('button', { name: 'תצוגה מקדימה', exact: true })
              .click()
            await page.locator('[data-fixture="copy"] table').waitFor()
            await page.locator('[data-fixture="suppression"] button').first().focus()
            await page.locator('[data-fixture="suppression"] input[type="checkbox"]').waitFor()
            assert.equal(
              await page
                .locator('[data-fixture="suppression"]')
                .getByRole('button', { name: 'הסרת חסימה' })
                .isDisabled(),
              true,
            )
            await capture('preview')
            await details.locator('summary').focus()
            await page.keyboard.press('Tab')
            await capture('keyboard')
            // Focus/hover are read-only; never activate mutation or send controls.
            const focus = []
            for (const control of await page
              .locator('button:enabled,input:enabled,select:enabled,summary')
              .all()) {
              await control.focus()
              await control.hover()
              focus.push(hash(JSON.stringify(await snapshot(page))))
            }
            await page.evaluate(() => {
              document.activeElement.blur()
              window.qa.setScenario('error')
            })
            await settle(page)
            await page.locator('[data-fixture="course"] button').click()
            await page.locator('[data-fixture="course"] [role="alert"]').waitFor()
            await capture('error')
            for (const scenario of ['denied', 'disabled']) {
              await page.evaluate((value) => window.qa.setScenario(value), scenario)
              await page.waitForFunction(
                () => !document.querySelector('[data-fixture="course"] main'),
              )
              for (const component of ['heartbeat', 'copy', 'suppression', 'grow'])
                assert.equal(
                  await page.locator(`[data-fixture="${component}"] > *`).count(),
                  0,
                  scenario + component,
                )
            }
            const calls = await page.evaluate(() => window.qa.calls)
            assert.deepEqual(
              await page.evaluate(() => window.qa.rejectedCalls),
              [],
              'no rejected fixture actions',
            )
            assert.ok(calls.length)
            assert.ok(
              calls.every(
                (call) =>
                  call.method === 'GET' ||
                  (call.url === '/admin/api/copy-course-emails-preview' && call.method === 'POST'),
              ),
            )
            assert.deepEqual(failures, [], 'no browser errors')
            assert.deepEqual(requests, [], 'no external or application requests')
            records.push({ states, focus, calls })
          } finally {
            await context.close()
          }
        }
        assert.deepEqual(records[1], records[0], `exact base parity ${width}/${theme}`)
        results.push({
          width,
          theme,
          states: records[0].states.map(({ name, png }) => ({
            name,
            png,
            computedEqual: true,
            pngEqual: true,
          })),
          focusStates: records[0].focus.length,
          networkRequests: 0,
          errors: 0,
        })
      }
  } finally {
    await browser.close()
  }
  sanitizer.writeTextFile(
    path.join(output, 'results.json'),
    JSON.stringify({ base: baseSHA, baselineHashes, results }, null, 2),
  )
  console.log(
    'PASS actual admin components: exact computed colors, geometry and PNGs; 390/1280 light/dark; preview/error/disabled/permission states',
  )
}
main().catch((error) => {
  console.error(error.stack)
  process.exitCode = 1
})
