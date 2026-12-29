'use strict'
// Actual components + production styles, isolated from DB and all remote writes.
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')

test('upcoming catalog action is secondary with a no-date note in both themes', {timeout: 90000}, async () => {
  const root = path.resolve(__dirname, '../..')
  const seed = fs.readFileSync(path.join(root, 'site/seed.ts'), 'utf8')
  const data = seed.slice(seed.indexOf('export const catalogMetadataSeed'), seed.indexOf('export const systemSeeds')).replaceAll('export const', 'const').replace(': PageData', '')
  const photos = seed.slice(seed.indexOf('const mountain ='), seed.indexOf('const signup'))
  const built = await require('esbuild').build({absWorkingDir:root,
    stdin:{contents:`import React from 'react';import {approvedPublicCopy} from './site/approved-public-copy';import {chronicDehydrationCopy as seriesCopy} from './site/chronic-dehydration-draft-copy';import {chronicDehydrationEntry} from './courses/chronic-dehydration-policy';import {renderToStaticMarkup} from 'react-dom/server';import {CatalogSection} from './site/renderer';${photos}\n${data}\nconst entries=catalogMetadataSeed.map(c=>({...c,body:c.description,linkLabel:c.buttonLabel,status:c.display==='open'?'open':'upcoming'}));export const html=renderToStaticMarkup(<div className="site-content"><CatalogSection section={catalogSeed.sections[0]} entries={entries} first/></div>);`,resolveDir:root,loader:'tsx'},
    bundle:true,write:false,platform:'node',format:'cjs',packages:'external',jsx:'automatic',loader:{'.css':'empty'},logLevel:'silent',
    plugins:[{name:'read-only-cms',setup(b){b.onLoad({filter:/site\/data\.ts$/},()=>({contents:'export const loadCatalogEntries=()=>[];export const loadLatestArticles=()=>[];export const loadSitePage=()=>null;',loader:'js'}));b.onLoad({filter:/site\/motion\.tsx$/},()=>({contents:'export const SiteMotion=()=>null;',loader:'js'}))}}]})
  const mod={exports:{}}
  new Function('module','exports','require',built.outputFiles[0].text)(mod,mod.exports,require)
  const css = ['app/tokens.css','site/site.css', 'site/article-image.css','site/articles.css'].map(p=>fs.readFileSync(path.join(root,p),'utf8')).join('\n')
  const server = http.createServer((req,res)=>{
    const font=/^\/courses\/masa-banishima\/fonts\/(journey-(?:serif|sans)(?:-latin)?\.woff2)$/.exec(req.url)
    if(font){res.setHeader('Content-Type','font/woff2');res.end(fs.readFileSync(path.join(root,'public/courses/masa-banishima/fonts',font[1])))}
    else {res.setHeader('Content-Type','text/html; charset=utf-8');res.end(`<html lang="he" dir="rtl"><style>${css}</style><body>${mod.exports.html}</body></html>`)}
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const browser=await require('playwright').chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
  try {
    const page=await browser.newPage({reducedMotion:'reduce',serviceWorkers:'block'})
    await page.route('**/*',r=>new URL(r.request().url()).origin===`http://127.0.0.1:${server.address().port}`&&r.request().method()==='GET'?r.continue():r.abort())
    await page.goto(`http://127.0.0.1:${server.address().port}/`)
    await page.locator('.site-course-card').first().waitFor()
    await page.evaluate(()=>document.fonts.ready)
    for(const width of [320,390,1280])for(const theme of ['light','dark']){
      await page.setViewportSize({width,height:900})
      await page.evaluate(t=>{document.documentElement.removeAttribute(t==='dark'?'data-light':'data-dark');document.documentElement.setAttribute('data-'+t,'')},theme)
      const cards=page.locator('.site-course-card')
      assert.equal(await cards.count(),2)
      const primary=cards.nth(0).locator('.site-button')
      const updates=cards.nth(1).locator('.site-button')
      assert.equal(await primary.getAttribute('class'),'site-button')
      assert.equal(await updates.getAttribute('class'),'site-button site-button-secondary')
      assert.equal(await updates.getAttribute('href'),'/courses/chronic-dehydration/enroll')
      assert.equal(await cards.nth(1).locator('small[id]').textContent(),'עדיין לא נקבע מועד')
      assert.equal(await updates.getAttribute('aria-describedby'),await cards.nth(1).locator('small[id]').getAttribute('id'))
      assert.equal(await cards.nth(0).locator('.site-course-action small').count(),0)
      assert.equal(await updates.evaluate(e=>getComputedStyle(e).backgroundColor),'rgba(0, 0, 0, 0)')
      assert.notEqual(await primary.evaluate(e=>getComputedStyle(e).backgroundColor),'rgba(0, 0, 0, 0)')
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
      for(const action of [primary,updates]){
        await action.focus()
        assert.equal(await action.evaluate(e=>e.matches(':focus-visible')),true)
        const box=await action.boundingBox()
        assert.ok(box.width>=44&&box.height>=44&&box.x>=0&&box.x+box.width<=width)
      }
      if(process.env.UX2W_SHOTS&&width!==320){fs.mkdirSync(process.env.UX2W_SHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.UX2W_SHOTS,`catalog-${width}-${theme}.png`),fullPage:true})}
    }
    await page.locator('.site-course-card').nth(1).locator('.site-button').click()
    assert.equal(new URL(page.url()).pathname,'/courses/chronic-dehydration/enroll')
    assert.equal(new URL(page.url()).hash,'')
  }finally{await browser.close();await new Promise(resolve=>server.close(resolve))}
})
