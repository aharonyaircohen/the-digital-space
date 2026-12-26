'use strict'
// Real Home/About routes + shared chrome and tokens; only CMS/auth reads are synthetic.
const {test} = require('node:test')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const os = require('node:os')
const {runHomeAbout} = require('./home-about.cjs')

test('approved Home and About render and navigate at 390/1280 in light/dark', {timeout: 180000}, async () => {
  const root = path.resolve(__dirname, '../..')
  const built = await require('esbuild').build({absWorkingDir: root,
    stdin: {contents: `import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';
      import Home from './app/(learner)/page';import About,{generateMetadata} from './app/(learner)/about/page';
      import {SiteHeader} from './app/(learner)/_components/site-header';import {SiteFooter} from './app/(learner)/_components/site-footer';
      import {SiteBreadcrumbs} from './app/(learner)/_components/site-breadcrumbs';
      export function metadata(){return generateMetadata()}
      export async function html(route){globalThis.__U2_PATHNAME=route;
        let content=route==='/about'?<About/>:await Home({searchParams:Promise.resolve({})});
        if(route==='/')content=await content.type(content.props);
        return renderToStaticMarkup(<><SiteHeader links={[]}/><SiteBreadcrumbs links={[]}/>{content}<SiteFooter/></>)};`, resolveDir: root, loader: 'tsx'},
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', jsx: 'automatic', loader: {'.css': 'empty'}, logLevel: 'silent',
    alias: {'next/navigation': path.join(root, 'tests/next-navigation-mock.mjs'), 'next/link': path.join(root, 'tests/next-navigation-mock.mjs')},
    plugins: [{name: 'owned-public-reads', setup(build) {
      build.onLoad({filter: /site\/data\.ts$/}, () => ({contents: `import {homeSeed,catalogSeed,catalogMetadataSeed} from './seed';import {buildSiteHome,approvedHomePage,homeCatalogEntries} from './home';
        export const loadSitePage=async()=>approvedHomePage(buildSiteHome(homeSeed,catalogSeed));
        export const loadCatalogEntries=async(path)=>homeCatalogEntries(catalogMetadataSeed.map(c=>({title:c.title,body:c.description,href:c.href,image:c.image,imageAlt:c.imageAlt,imageCredit:c.imageCredit,formatLabel:c.formatLabel,status:c.display==='open'?'open':'upcoming',statusLabel:c.statusLabel,linkLabel:c.buttonLabel})));
        export const loadLatestArticles=async()=>[];`, loader: 'ts'}))
      build.onLoad({filter: /learner-data\.ts$/}, () => ({contents: 'export const readLearnerAuth=async()=>({user:null});', loader: 'js'}))
      build.onLoad({filter: /site\/motion\.tsx$/}, () => ({contents: 'export const SiteMotion=()=>null;', loader: 'js'}))
      build.onLoad({filter: /auth\/learner-logout\.ts$/}, () => ({contents: 'export const logoutLearner=()=>{};', loader: 'js'}))
    }}]})
  const mod = {exports: {}}
  new Function('module', 'exports', 'require', built.outputFiles[0].text)(mod, mod.exports, name => {
    const value = require(name)
    return name.startsWith('@mui/') && value.default ? value.default : value
  })
  const pages = {'/': await mod.exports.html('/'), '/about': await mod.exports.html('/about')}
  const css = ['app/tokens.css', 'site/site.css', 'site/about.css', 'site/brand-footer.css', 'site/article-image.css', 'site/home-canonical.css'].map(file => fs.readFileSync(path.join(root, file), 'utf8')).join('\n')
  const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')
  const previous = process.env.SERVER_URL
  const server = http.createServer((request, response) => {
    const pathname = new URL(request.url, 'http://127.0.0.1').pathname
    if (pathname.startsWith('/courses/masa-banishima/fonts/') || pathname === '/courses/masa-banishima/mark.svg') {
      const file = path.join(root, 'public', pathname)
      if (!fs.existsSync(file)) {response.writeHead(404).end(); return}
      response.setHeader('Content-Type', pathname.endsWith('.svg') ? 'image/svg+xml' : 'font/woff2')
      response.end(fs.readFileSync(file)); return
    }
    if (!pages[pathname]) {response.writeHead(404).end(); return}
    const metadata = pathname === '/about' ? mod.exports.metadata() : null
    const head = metadata ? `<title>${escape(metadata.title.absolute)}</title><link rel="canonical" href="${escape(metadata.alternates.canonical)}"><meta name="description" content="${escape(metadata.description)}"><meta name="robots" content="noindex, nofollow"><meta property="og:url" content="${escape(metadata.openGraph.url)}">` : ''
    response.setHeader('Content-Type', 'text/html; charset=utf-8')
    response.end(`<html lang="he" dir="rtl"><head>${head}<style>${css}</style></head><body>${pages[pathname]}</body></html>`)
  })
  let browser
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const baseUrl = `http://127.0.0.1:${server.address().port}`
    process.env.SERVER_URL = baseUrl
    browser = await require('playwright').chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
    const outDir = process.env.HOME_ABOUT_SHOTS || fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'home-about-'))
    await runHomeAbout({browser, baseUrl, outDir, expected: require('../../tests/home-about-expected.cjs')(root)})
  } finally {
    await browser?.close()
    await new Promise(resolve => server.close(resolve))
    if (previous === undefined) delete process.env.SERVER_URL
    else process.env.SERVER_URL = previous
  }
})
