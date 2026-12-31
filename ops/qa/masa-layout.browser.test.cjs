'use strict'
// Real journey template, approved seed sections and production styles; no DB or sending.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const {inspectUsability} = require('./visual-pr-gate.cjs')
function contrast(a, b) {
  const luminance = (color) =>
    color
      .match(/[\d.]+/g)
      .slice(0, 3)
      .map(Number)
      .map((n) => n / 255)
      .map((n) => (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4))
      .reduce((sum, n, i) => sum + n * [0.2126, 0.7152, 0.0722][i], 0)
  const x = luminance(a),
    y = luminance(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

test(
  'masa surfaces, mobile charts, CTA price and intrinsic hero image stay readable in both themes',
  { timeout: 90000 },
  async () => {
    const root = path.resolve(__dirname, '../..')
    // Read only the approved home data declaration, excluding all seed writes/imports.
    const seed = fs.readFileSync(path.join(root, 'site/seed.ts'), 'utf8')
    const seedData = seed.slice(
      seed.indexOf('const mountain ='),
      seed.indexOf('export const waterSeed'),
    )
    const built = await require('esbuild').build({
      absWorkingDir: root,
      stdin: {
        contents: `import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import WelcomePage from './app/(landing)/courses/masa-banishima/welcome/page';import {JourneyBody} from './app/(landing)/courses/masa-banishima/body';import {SectionRenderer} from './site/renderer';import copy from './content/journey-copy.json';import {homeCopy} from './site/home-about-copy';import {approvedPublicCopy} from './site/approved-public-copy';${seedData.replace('export const homeSeed: PageData', 'const homeSeed')}\nexport const welcome=WelcomePage().then(page=>renderToStaticMarkup(page));export const html=renderToStaticMarkup(<JourneyBody copy={copy} overview={<div className="site-content course-overview">{homeSeed.sections.filter(s=>['method','how','results','questions'].includes(s.anchor)).map((s,i)=><SectionRenderer key={i} section={s} path="/courses/masa-banishima"/>)}</div>}/>);`,
        resolveDir: root,
        loader: 'tsx',
      },
      bundle: true,
      write: false,
      platform: 'node',
      format: 'cjs',
      packages: 'external',
      jsx: 'automatic',
      loader: { '.css': 'empty', '.module.css': 'empty' },
      plugins: [
        {
          name: 'read-only',
          setup(b) {
            b.onLoad({filter: /journey\/policy\.ts$/}, () => ({contents: 'export const masaJourneyEnabled=()=>false;', loader: 'js'}))
            b.onLoad({filter: /journey\/status\.ts$/}, () => ({contents: 'export const masaPaymentStatus=()=>{throw Error("layout fixture must not query payments")};', loader: 'js'}))
            b.onResolve({filter: /^(payload|@payload-config|next\/headers)$/}, args => ({path: args.path, namespace: 'server-only'}))
            b.onLoad({filter: /.*/, namespace: 'server-only'}, () => ({contents: 'export default {}; export const getPayload=()=>{throw Error("layout fixture must not initialize Payload")}; export const headers=()=>new Headers();', loader: 'js'}))
            b.onLoad({ filter: /auth\/google-config\.ts$/ }, () => ({contents: 'export const googleConfig=()=>null;', loader: 'js'}))
            b.onLoad({ filter: /site\/article-pages\.tsx$/ }, () => ({
              contents: 'export const heroURL=()=>undefined;',
              loader: 'js',
            }))
            b.onLoad({ filter: /site\/data\.ts$/ }, () => ({
              contents:
                'export const sitePayload=()=>null;export const loadCatalogEntries=()=>[];export const loadLatestArticles=()=>[];export const loadSitePage=()=>null;',
              loader: 'js',
            }))
            b.onResolve({ filter: /next\/navigation/ }, () => ({
              path: 'navigation',
              namespace: 'mock',
            }))
            b.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({
              contents: 'export const notFound=()=>{};',
              loader: 'js',
            }))
          },
        },
      ],
      logLevel: 'silent',
    })
    const mod = { exports: {} }
    new Function('module', 'exports', 'require', built.outputFiles[0].text)(
      mod,
      mod.exports,
      require,
    )
    const welcome = await mod.exports.welcome
    const css = [
      'app/tokens.css',
      'site/site.css', 'site/article-image.css',
      'public/courses/masa-banishima/design.css',
      'public/courses/masa-banishima/consent.css',
    ]
      .map((p) => fs.readFileSync(path.join(root, p), 'utf8'))
      .join('\n')
    const server = http.createServer((req, res) => {
      const asset =
        /^\/courses\/masa-banishima\/(hero\.webp|mark\.svg|fonts\/journey-(?:sans|serif)(?:-latin)?\.woff2)$/.exec(
          req.url,
        )
      if (asset) {
        res.setHeader(
          'Content-Type',
          asset[1].endsWith('webp') ? 'image/webp' : asset[1].endsWith('svg') ? 'image/svg+xml' : 'font/woff2',
        )
        res.end(
          fs.readFileSync(
            path.join(root, 'public/courses/masa-banishima', asset[1]),
          ),
        )
        return
      }
      res.setHeader('Content-Type', 'text/html; charset=utf-8')
      res.end(
        `<html lang="he" dir="rtl"><head><style>${css}</style></head><body>${req.url === '/welcome' ? welcome : mod.exports.html}</body></html>`,
      )
    })
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    let browser
    try {
      browser = await require('playwright').chromium.launch(
        require('./browser-launch.cjs').chromiumLaunchOptions(),
      )
      const page = await browser.newPage({ reducedMotion: 'reduce', serviceWorkers: 'block' })
      const origin = `http://127.0.0.1:${server.address().port}`
      await page.route('**/*', (r) =>
        new URL(r.request().url()).origin === origin && r.request().method() === 'GET'
          ? r.continue()
          : r.abort(),
      )
      await page.goto(`http://127.0.0.1:${server.address().port}`)
      await page.evaluate(() => document.fonts.ready)
      await page.locator('.hero-art img').evaluate(img => img.decode())
      for (const width of [320, 390, 1280])
        for (const theme of ['light', 'dark']) {
          await page.setViewportSize({ width, height: 900 })
          await page.evaluate((t) => {
            document.documentElement.removeAttribute('data-light')
            document.documentElement.removeAttribute('data-dark')
            document.documentElement.setAttribute('data-' + t, '')
          }, theme)
          const state = await page.evaluate(() => {
            const background = (e) => {
              for (let node = e; node; node = node.parentElement) {
                const bg = getComputedStyle(node).backgroundColor
                if (bg !== 'rgba(0, 0, 0, 0)') return bg
              }
              return 'rgb(255,255,255)'
            }
            const box = (e) => {
              const r = e.getBoundingClientRect()
              return { x: r.x, y: r.y, width: r.width, height: r.height }
            }
            return {
              overflow: document.documentElement.scrollWidth > innerWidth,
              surfaces: [
                ...document.querySelectorAll(
                  'main section,.result-group,.practice-stage,.site-stat',
                ),
              ].map((e) => ({
                name: e.className,
                bg: getComputedStyle(e).backgroundColor,
              })),
              prices: [
                ...document.querySelectorAll('.save-spot-with-price'),
              ].map((e) => ({
                cta: box(e.querySelector('a')),
                price: box(e.querySelector('.cta-price')),
              })),
              labels: [
                ...document.querySelectorAll(
                  '.result-bar data,.result-legend,.site-stat-values small',
                ),
              ].map((e) => ({
                size: parseFloat(getComputedStyle(e).fontSize),
                ink: getComputedStyle(e).color,
                bg: background(e),
              })),
              tones: [...document.querySelectorAll('.result-fill')].map(
                (e) => ({
                  ink: getComputedStyle(e).fill,
                  bg: background(e.parentElement),
                }),
              ),
              bars: [...document.querySelectorAll('.result-bar svg')].map((e) =>
                box(e),
              ),
              cards: [...document.querySelectorAll('.site-stat')].map((e) =>
                box(e),
              ),
              hero: {
                naturalWidth: document.querySelector('.hero-art img').naturalWidth,
                naturalHeight: document.querySelector('.hero-art img').naturalHeight,
                widthAttr: document.querySelector('.hero-art img').getAttribute('width'),
                heightAttr: document.querySelector('.hero-art img').getAttribute('height'),
                priority: document.querySelector('.hero-art img').fetchPriority,
                radius: getComputedStyle(document.querySelector('.hero-orbit')).borderRadius,
                overflow: getComputedStyle(document.querySelector('.hero-orbit')).overflow,
                border: getComputedStyle(document.querySelector('.hero-orbit')).borderTopWidth,
                display: getComputedStyle(document.querySelector('.hero-art img')).display,
                ...box(document.querySelector('.hero-art img')),
                opacity: getComputedStyle(document.querySelector('.hero-art'))
                  .opacity,
                mask: getComputedStyle(document.querySelector('.hero-art img'))
                  .maskImage,
                src: document
                  .querySelector('.hero-art img')
                  .getAttribute('src'),
              },
            }
          })
          const label = `${width} ${theme}`
          const fonts = await page.evaluate(() => [...document.querySelectorAll('body *')]
            .filter(el => el.getBoundingClientRect().width && [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()))
            .map(el => getComputedStyle(el).fontFamily.split(',')[0].replaceAll('"', '')))
          assert.ok(fonts.length > 100 && fonts.every(font => ['JourneySans', 'JourneySerif'].includes(font)), 'Journey fonts only ' + label)
          assert.equal(await page.evaluate(() => document.fonts.check('16px JourneySans', 'נשימה 520 ₪') && document.fonts.check('24px JourneySerif', 'מסע 7')), true, 'self-hosted fonts loaded ' + label)
          const usability = await page.evaluate(inspectUsability)
          assert.deepEqual(usability.tapTargets, [], 'all links and controls >=44px ' + label)
          assert.equal(state.overflow, false, label)
          assert.equal(state.prices.length, 2, 'both signup CTAs rendered ' + label)
          const notes = page.locator('.registration-note')
          assert.equal(await notes.count(), 2, 'both signup decisions explain date and next steps ' + label)
          const faqText = await page.locator('#faq details').last().locator('p').textContent()
          for (const id of ['hero-registration-note', 'details-registration-note']) {
            const note = page.locator('#' + id)
            assert.equal(await note.isVisible(), true, 'explanation visible with closed FAQ ' + label)
            assert.equal(await note.textContent(), faqText, 'same published CMS wording ' + label)
            assert.equal(await page.locator(`a[aria-describedby="${id}"]`).count(), 1)
            const box = await note.boundingBox()
            assert.ok(box.width > 0 && box.x >= 0 && box.x + box.width <= width, 'note wraps within viewport ' + label)
          }
          assert.ok(faqText.includes('המועד החדש יפורסם בקרוב'))
          assert.ok(faqText.includes('לתשלום'))
          if (process.env.UX1W_SHOTS && width !== 320) {
            fs.mkdirSync(process.env.UX1W_SHOTS, {recursive: true})
            await page.screenshot({path: path.join(process.env.UX1W_SHOTS, `masa-${width}-${theme}.png`), fullPage: true})
          }
          assert.equal(state.cards.length, 8, 'approved report rendered ' + label)
          for (const p of state.prices) {
            assert.ok(
              Math.abs(
                p.cta.y + p.cta.height / 2 - (p.price.y + p.price.height / 2),
              ) < 2,
              'price shares CTA row ' + label,
            )
            assert.ok(
              Math.abs(p.cta.x - (p.price.x + p.price.width)) < 25,
              'price adjacent ' + label,
            )
          }
          assert.ok(
            state.labels.every((n) => n.size >= 14),
            'readable labels ' + label,
          )
          for (const text of state.labels)
            assert.ok(
              contrast(text.ink, text.bg) >= 4.5,
              'label contrast ' + label,
            )
          for (const tone of state.tones)
            assert.ok(contrast(tone.ink, tone.bg) >= 3, 'bar contrast ' + label)
          assert.ok(
            state.bars.every((b) => b.height >= 12 && b.width >= 140),
            'readable bars ' + label,
          )
          if (width <= 390)
            assert.ok(
              state.cards.every((b) => b.width >= width - 80),
              'full-width report cards ' + label,
            )
          assert.equal(state.hero.src, '/courses/masa-banishima/hero.webp')
          assert.equal(state.hero.naturalWidth, 1520)
          assert.equal(state.hero.naturalHeight, 1420)
          assert.equal(state.hero.widthAttr, '760')
          assert.equal(state.hero.heightAttr, '710')
          assert.equal(state.hero.priority, 'high')
          assert.equal(state.hero.radius, '16px')
          assert.equal(state.hero.overflow, 'hidden')
          assert.equal(state.hero.border, '1px')
          assert.equal(state.hero.display, 'block')
          assert.equal(state.hero.opacity, '1')
          assert.equal(state.hero.mask, 'none')
          assert.ok(
            state.hero.width >= Math.min(width - 80, 280),
            'hero size ' + label,
          )
          for (const s of state.surfaces) {
            const rgb = s.bg.match(/[\d.]+/g)?.map(Number)
            if (rgb && rgb[3] !== 0 && theme === 'dark')
              assert.ok(
                contrast('rgb(255, 255, 255)', s.bg) >= 7,
                'dark surface ' + s.name + ' ' + s.bg,
              )
          }
          if (process.env.MASA_SHOTS && width !== 320) {
            fs.mkdirSync(process.env.MASA_SHOTS, { recursive: true })
            await page.screenshot({
              path: path.join(
                process.env.MASA_SHOTS,
                `after-${width}-${theme}.png`,
              ),
              fullPage: true,
            })
          }
        }
      await page.locator('#faq summary').first().click()
      assert.equal(
        await page.locator('#faq details').first().getAttribute('open'),
        '',
      )
      await page.goto(`http://127.0.0.1:${server.address().port}/welcome`)
      await page.evaluate(() => document.fonts.ready)
      for (const width of [320, 390, 1280]) for (const theme of ['light', 'dark']) {
        await page.setViewportSize({width, height: 900})
        await page.evaluate(t => {
          document.documentElement.removeAttribute('data-light')
          document.documentElement.removeAttribute('data-dark')
          document.documentElement.setAttribute('data-' + t, '')
        }, theme)
        const state = await page.evaluate(inspectUsability)
        assert.deepEqual(state.tapTargets, [], `welcome ${width} ${theme} targets`)
        assert.equal(state.overflow, false, `welcome ${width} ${theme} overflow`)
        assert.equal(await page.locator('.footer .brand').count(), 1)
        if (process.env.MASA_SHOTS && width !== 320) await page.screenshot({path: path.join(process.env.MASA_SHOTS, `after-welcome-${width}-${theme}.png`), fullPage: true})
      }
      console.log(
        'PASS 3 widths × 2 themes: dark surfaces, labels, bars, report cards, adjacent price, full-size WebP, FAQ',
      )
    } finally {
      await browser?.close()
      await new Promise((r) => server.close(r))
    }
  },
)
