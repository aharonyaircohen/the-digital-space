'use strict'
// Real home route/renderer, synthetic auth and CMS reads; loopback only, no database.
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')

test('home guest and learner actions retain RTL layout in both themes', {timeout:90000}, async () => {
  const root = path.resolve(__dirname, '../..')
  const seed = fs.readFileSync(path.join(root, 'site/seed.ts'), 'utf8')
  const data = seed.slice(seed.indexOf('const mountain ='), seed.indexOf('export const waterSeed')).replace('export const homeSeed: PageData', 'const homeSeed')
  const built = await require('esbuild').build({absWorkingDir:root,
    stdin:{contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import Home from './app/(learner)/page';import {learningArea} from './site/learning-area';import {setUser} from './app/(learner)/_components/learner-data';export {learningArea};export async function html(signedIn){setUser(signedIn?{role:'learner'}:null);const route=await Home({searchParams:Promise.resolve({})});return renderToStaticMarkup(await route.type(route.props));}`, resolveDir:root,loader:'tsx'},
    bundle:true,write:false,platform:'node',format:'cjs',packages:'external',jsx:'automatic',loader:{'.css':'empty'},logLevel:'silent',
    plugins:[{name:'read-only-fixture',setup(b){
      b.onLoad({filter:/site\/data\.ts$/},()=>({contents:`import {homeCopy} from './home-about-copy';import {approvedPublicCopy} from './approved-public-copy';${data}\nexport const loadSitePage=()=>({...homeSeed,sections:[{...homeSeed.sections[0],primaryHref:'/courses',primaryLabel:'הקורסים במרחב',secondaryHref:'/about',secondaryLabel:'מי אני'}]});export const loadCatalogEntries=()=>[];export const loadLatestArticles=()=>[];`,loader:'ts'}))
      b.onLoad({filter:/learner-data\.ts$/},()=>({contents:'let user=null;export const setUser=value=>{user=value};export const readLearnerAuth=async()=>({user});',loader:'js'}))
      b.onLoad({filter:/site\/seo\.ts$/},()=>({contents:'export const pageMetadata=()=>({});',loader:'js'}))
      b.onLoad({filter:/site\/motion\.tsx$/},()=>({contents:'export const SiteMotion=()=>null;',loader:'js'}))
    }}]})
  const mod={exports:{}}
  new Function('module','exports','require',built.outputFiles[0].text)(mod,mod.exports,require)
  const pages = {guest:await mod.exports.html(false),learner:await mod.exports.html(true)}
  const css=['app/tokens.css','site/site.css', 'site/article-image.css'].map(p=>fs.readFileSync(path.join(root,p),'utf8')).join('\n')
  const server=http.createServer((req,res)=>{
    const font=/^\/courses\/masa-banishima\/(fonts\/journey-(?:sans|serif)(?:-latin)?\.woff2)$/.exec(req.url)
    if(font){res.setHeader('Content-Type','font/woff2');res.end(fs.readFileSync(path.join(root,'public/courses/masa-banishima',font[1])));return}
    res.setHeader('Content-Type','text/html; charset=utf-8')
    res.end(`<html lang="he" dir="rtl"><style>${css}</style><body>${pages[req.url==='/learner'?'learner':'guest']}</body></html>`)
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  let browser
  try {
    browser=await require('playwright').chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
    const page=await browser.newPage({reducedMotion:'reduce',serviceWorkers:'block'})
    const origin=`http://127.0.0.1:${server.address().port}`
    await page.route('**/*',r=>new URL(r.request().url()).origin===origin&&r.request().method()==='GET'?r.continue():r.abort())
    for(const state of ['guest','learner']) {
      await page.goto(origin+'/'+state)
      await page.evaluate(()=>document.fonts.ready)
      for(const width of [320,390,1280]) for(const theme of ['light','dark']) {
        await page.setViewportSize({width,height:900})
        await page.evaluate(t=>{document.documentElement.removeAttribute('data-'+(t==='light'?'dark':'light'));document.documentElement.setAttribute('data-'+t,'')},theme)
        const actions=page.locator('.site-hero .site-actions a')
        assert.equal(await actions.count(),2)
        assert.equal(await actions.first().getAttribute('href'),state==='learner'?mod.exports.learningArea.href:'/courses')
        assert.equal(await actions.first().getAttribute('class'),'site-button')
        assert.equal((await actions.first().textContent()).replace('↗',''),state==='learner'?mod.exports.learningArea.label:'הקורסים במרחב')
        assert.equal(await actions.last().getAttribute('href'),'/about')
        assert.equal(await actions.last().getAttribute('class'),'site-button site-button-secondary')
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
        for(const a of await actions.all()){const box=await a.boundingBox();assert.ok(box.height>=44&&box.width>=44&&box.x>=0&&box.x+box.width<=width)}
        if(process.env.UX1W_SHOTS&&width!==320){fs.mkdirSync(process.env.UX1W_SHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.UX1W_SHOTS,`home-${state}-${width}-${theme}.png`),fullPage:true})}
      }
    }
  } finally {await browser?.close();await new Promise(resolve=>server.close(resolve))}
})
