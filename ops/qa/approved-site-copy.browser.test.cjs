'use strict'
// Real public loader, route renderers and styles; only CMS/auth reads are synthetic.
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const {runApprovedSiteCopy} = require('./approved-site-copy.cjs')

test('approved copy replaces existing CMS rows across all six pages in both themes and viewports', {timeout: 300000}, async () => {
  const root = path.resolve(__dirname, '../..')
  const built = await require('esbuild').build({absWorkingDir: root,
    stdin: {contents: `import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';
      import About from './app/(learner)/about/page';import {ContentPage,CourseOverview} from './site/renderer';
      import {JourneyBody} from './app/(landing)/courses/masa-banishima/body';
      import {SiteHeader} from './app/(learner)/_components/site-header';import {SiteFooter} from './app/(learner)/_components/site-footer';
      import {SiteBreadcrumbs} from './app/(learner)/_components/site-breadcrumbs';
      import {homeSeed,waterSeed,catalogSeed,catalogMetadataSeed} from './site/seed';import {buildSiteHome,courseOverviewPath} from './site/home';
      import {buildSystemsPage} from './site/systems';
      import {journeyCopy,journeySeedCopy} from './site/journey';import {loadSiteMenu,loadSiteJourney} from './site/data';
      const storedCopy={...journeySeedCopy,heroSubtitle:journeySeedCopy.heroSubtitle+' CMS–preserved—text'};
      const menu={key:'primary',links:[{href:'/water',label:'CMS–menu—label'}]};
      const home=structuredClone(buildSiteHome(homeSeed,catalogSeed));
      const water=structuredClone(waterSeed),catalog=structuredClone(catalogSeed),systems=buildSystemsPage(homeSeed,catalogSeed,'Existing guide');
      const overview={...structuredClone(homeSeed),path:courseOverviewPath,sections:structuredClone(homeSeed.sections.filter(s=>['method','how','results','questions'].includes(s.anchor)))};
      for(const page of [home,water,catalog,systems,overview])for(const section of page.sections){
        if(section.type==='hero' && page!==systems)section.title='Previous CMS heading';
        if(section.type==='hero'||['explore','catalog','water-story','guides','method'].includes(section.anchor))section.body='Previous CMS description';
        if(['explore','catalog','water-story','water-updates','method'].includes(section.anchor))section.eyebrow='Previous CMS eyebrow';
        if(section.anchor==='water-story'||section.anchor==='water-updates'||section.anchor==='method')section.title='Previous CMS heading';
        if(section.type==='hero' && page===home)section.note='Previous CMS caption';
        if(section.anchor==='results')section.body=section.body.replace('0-10','0–10').replace(' - ',' — ');
        if(section.note&&!section.note.startsWith('source:'))section.note+=' CMS–preserved—text';
        for(const entry of section.entries||[])entry.body='Previous CMS card description';
      }
      const pages=[home,water,catalog,systems,overview];
      globalThis.__approvedCopyPayload={find:async q=>({docs:q.collection==='site-pages'?pages.filter(p=>p.path===q.where.path.equals):q.collection==='site-menus'?[menu]:q.collection==='site-journeys'?[{slug:'masa-banishima',_status:'published',copy:storedCopy}]:q.collection==='courses'?catalogMetadataSeed.map((catalog,i)=>({id:900+i,catalog:{...catalog,description:'Previous CMS course description'}})):[]})};
      export async function html(route){globalThis.__U2_PATHNAME=route;
        let content=route==='/about'?<About/>:route==='/courses/masa-banishima'?<JourneyBody copy={journeyCopy((await loadSiteJourney('masa-banishima')).copy)} checkoutActive={false} overview={await CourseOverview()}/>:await ContentPage({path:route});
        const links=(await loadSiteMenu('primary')).links;
        return renderToStaticMarkup(route==='/courses/masa-banishima'?content:<><SiteHeader links={links}/><SiteBreadcrumbs links={links}/>{content}<SiteFooter/></>)};`, resolveDir: root, loader: 'tsx'},
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', jsx: 'automatic', loader: {'.css': 'empty', '.module.css': 'empty'}, logLevel: 'silent',
    alias: {'next/navigation': path.join(root, 'tests/next-navigation-mock.mjs'), 'next/link': path.join(root, 'tests/next-navigation-mock.mjs')},
    plugins: [{name: 'read-only-public-fixture', setup(build) {
      build.onResolve({filter: /^@payload-config$/}, () => ({path: 'fixture-config', namespace: 'fixture'}))
      build.onLoad({filter: /.*/, namespace: 'fixture'}, () => ({contents: 'export default {};', loader: 'js'}))
      build.onLoad({filter: /site\/motion\.tsx$/}, () => ({contents: 'export const SiteMotion=()=>null;', loader: 'js'}))
      build.onLoad({filter: /learner-data\.ts$/}, () => ({contents: 'export const readLearnerAuth=async()=>({user:null});', loader: 'js'}))
      build.onLoad({filter: /auth\/learner-logout\.ts$/}, () => ({contents: 'export const logoutLearner=()=>{};', loader: 'js'}))
      build.onLoad({filter: /auth\/google-config\.ts$/}, () => ({contents: 'export const googleConfig=()=>null;', loader: 'js'}))
    }}]})
  const mod = {exports: {}}
  new Function('module', 'exports', 'require', built.outputFiles[0].text)(mod, mod.exports, name => {
    if (name === 'payload') return {getPayload: async () => globalThis.__approvedCopyPayload}
    if (name === 'next/server') return {connection: async () => {}}
    const value = require(name)
    return name.startsWith('@mui/') && value.default ? value.default : value
  })
  const routes = ['/', '/about', '/water', '/systems', '/courses', '/courses/masa-banishima']
  const pages = Object.fromEntries(await Promise.all(routes.map(async route => [route, await mod.exports.html(route)])))
  const sharedCSS = ['app/tokens.css', 'site/site.css', 'site/home-canonical.css', 'site/about.css', 'site/brand-footer.css', 'site/article-image.css'].map(file => fs.readFileSync(path.join(root, file), 'utf8')).join('\n')
  const server = http.createServer((request, response) => {
    const pathname = new URL(request.url, 'http://127.0.0.1').pathname
    if (pathname.startsWith('/courses/masa-banishima/') && !routes.includes(pathname)) {
      const file = path.resolve(root, 'public', '.' + pathname)
      if (!file.startsWith(path.join(root, 'public') + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {response.writeHead(404).end(); return}
      response.setHeader('Content-Type', file.endsWith('.css') ? 'text/css' : file.endsWith('.svg') ? 'image/svg+xml' : file.endsWith('.webp') ? 'image/webp' : 'font/woff2')
      response.end(fs.readFileSync(file)); return
    }
    if (!pages[pathname]) {response.writeHead(404).end(); return}
    response.setHeader('Content-Type', 'text/html; charset=utf-8')
    response.end('<!doctype html><html lang="he" dir="rtl"><head><style>' + sharedCSS + '</style></head><body>' + pages[pathname] + '</body></html>')
  })
  let browser
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const baseUrl = 'http://127.0.0.1:' + server.address().port
    browser = await require('playwright').chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
    assert.ok(process.env.APPROVED_COPY_SHOTS, 'APPROVED_COPY_SHOTS is required')
    const cells = await runApprovedSiteCopy({browser, baseUrl, outDir: process.env.APPROVED_COPY_SHOTS, root})
    assert.equal(cells.length, 24)
  } finally {
    await browser?.close()
    await new Promise(resolve => server.close(resolve))
    delete globalThis.__approvedCopyPayload
  }
})
