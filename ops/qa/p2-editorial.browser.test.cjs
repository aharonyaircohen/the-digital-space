'use strict'
// Actual components + production styles, isolated from DB and all remote writes.
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')

test('catalog, reading alignment, mobile breadcrumbs and editorial images use the shared design system', {timeout: 90000}, async () => {
  const root = path.resolve(__dirname, '../..')
  const seed = fs.readFileSync(path.join(root, 'site/seed.ts'), 'utf8')
  const data = seed.slice(seed.indexOf('export const catalogMetadataSeed'), seed.indexOf('export const systemSeeds')).replaceAll('export const', 'const').replace(': PageData', '')
  const photos = seed.slice(seed.indexOf('const mountain ='), seed.indexOf('const signup'))
  const built = await require('esbuild').build({
    absWorkingDir: root,
    stdin: {contents: `import React from 'react';import {approvedPublicCopy} from './site/approved-public-copy';import {chronicDehydrationCopy as seriesCopy} from './site/chronic-dehydration-draft-copy';import {chronicDehydrationEntry} from './courses/chronic-dehydration-policy';import {createRoot} from 'react-dom/client';import Box from '@mui/material/Box';import {LearnerTheme} from './app/(learner)/_components/learner-theme';import {SiteBreadcrumbs} from './app/(learner)/_components/site-breadcrumbs';import {readingTextStyles} from './app/(learner)/_components/reading-text';import {CatalogSection} from './site/renderer';import {ArticleCards} from './site/article-pages';${photos}\n${data}\nglobalThis.__U2_PATHNAME='/learn/2/survey';const entries=catalogMetadataSeed.map(c=>({...c,body:c.description,linkLabel:c.buttonLabel,status:c.display==='open'?'open':'upcoming'}));createRoot(document.getElementById('root')).render(<LearnerTheme><SiteBreadcrumbs links={[{href:'/learn',label:'הקורסים שלי'},{href:'/learn/2',label:catalogMetadataSeed[1].title.repeat(3)}]}/><main className="site-content"><CatalogSection section={catalogSeed.sections[0]} entries={entries} first/><div className="site-wrap article-main"><ArticleCards articles={['מים','תודעה','תזונה','בריאות'].map((topic,i)=>({id:i,sourceId:i+1,title:catalogMetadataSeed[i%2].title,topic,publishedAt:'2026-12-17'}))}/></div><Box data-reading sx={{...readingTextStyles,maxWidth:'var(--reading)',mx:'auto'}}><p style={{textAlign:'center'}}>{catalogMetadataSeed[0].description.repeat(3)}</p><ul><li style={{textAlign:'center'}}>{catalogMetadataSeed[1].description}</li></ul></Box></main></LearnerTheme>);`, resolveDir: root, loader: 'tsx'},
    bundle: true, write: false, platform: 'browser', jsx: 'automatic', loader: {'.css':'empty'},
    alias: {'next/navigation':path.join(root,'tests/next-navigation-mock.mjs'),'next/link':path.join(root,'tests/next-navigation-mock.mjs')},
    plugins: [{name:'no-db',setup(b){b.onLoad({filter:/site\/data\.ts$/},()=>({contents:'export const sitePayload=()=>null;export const loadCatalogEntries=()=>[];export const loadLatestArticles=()=>[];export const loadSitePage=()=>null;',loader:'js'}));b.onLoad({filter:/site\/articles\.ts$/},()=>({contents:'export const articleTopics=[];export const readArticles=()=>[];export const resolveArticleAssets=()=>({});export const articleHTML=()=>"";export const validArticleSourceId=()=>true;',loader:'js'}))}}],
    define:{'process.env.NODE_ENV':'"test"'},logLevel:'silent',
  })
  const css = ['app/tokens.css','site/site.css', 'site/article-image.css','site/articles.css'].map(p=>fs.readFileSync(path.join(root,p),'utf8')).join('\n')
  const server = http.createServer((req,res)=>{
    const font=/^\/courses\/masa-banishima\/fonts\/(journey-(?:serif|sans)(?:-latin)?\.woff2)$/.exec(req.url)
    if(font){res.setHeader('Content-Type','font/woff2');res.end(fs.readFileSync(path.join(root,'public/courses/masa-banishima/fonts',font[1])))}
    else if(req.url==='/fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(built.outputFiles[0].contents)}
    else {res.setHeader('Content-Type','text/html; charset=utf-8');res.end(`<html lang="he" dir="rtl"><style>${css}</style><body><div id="root"></div><script src="/fixture.js"></script></body></html>`)}
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const browser=await require('playwright').chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
  try {
    const page=await browser.newPage({reducedMotion:'reduce'})
    await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort())
    const errors=[];page.on('pageerror',error=>errors.push(error.message))
    await page.goto(`http://127.0.0.1:${server.address().port}/`)
    await page.waitForFunction(()=>document.querySelector('.site-course-card'),{},{timeout:10000}).catch(error=>{assert.deepEqual(errors,[],'fixture must render without browser errors');throw error})
    assert.deepEqual(errors,[],'fixture must render without browser errors')
    await page.locator('.site-course-card').first().waitFor()
    await page.evaluate(()=>document.fonts.ready)
    for(const width of [320,390,1280])for(const theme of ['light','dark']){
      await page.setViewportSize({width,height:900})
      await page.evaluate(t=>{document.documentElement.removeAttribute(t==='dark'?'data-light':'data-dark');document.documentElement.setAttribute('data-'+t,'')},theme)
      const state=await page.evaluate(()=>{
        const rect=e=>e.getBoundingClientRect()
        const crumbs=document.querySelector('[data-site-breadcrumbs]')
        const catalog=document.querySelector('.site-catalog')
        const cards=[...document.querySelectorAll('.site-course-card')]
        return {overflow:document.documentElement.scrollWidth>innerWidth,h1:document.querySelectorAll('h1').length,headings:cards.map(c=>c.querySelector('h2')?.textContent),
          bottomGap:rect(catalog).bottom-Math.max(...cards.map(c=>rect(c).bottom)),
          crumbs:{links:crumbs.querySelectorAll('a').length,overflow:crumbs.scrollWidth>crumbs.clientWidth,href:crumbs.querySelector('a').getAttribute('href')},
          reading:[...document.querySelectorAll('[data-reading] p,[data-reading] li')].map(e=>getComputedStyle(e).textAlign),
          previews:[...document.querySelectorAll('.article-preview')].map(e=>({ratio:rect(e).width/rect(e).height,radius:getComputedStyle(e).borderRadius,filter:getComputedStyle(e.firstElementChild).filter,src:e.firstElementChild.src})),
        }
      })
      const label=`${width} ${theme}`
      assert.equal(state.overflow,false,label)
      assert.equal(state.h1,1,label)
      assert.ok(state.headings.every(Boolean),label)
      assert.ok(state.bottomGap>=39&&state.bottomGap<=42,'catalog finish '+label)
      assert.equal(state.crumbs.links,1,label)
      assert.equal(state.crumbs.href,'/learn/2',label)
      assert.equal(state.crumbs.overflow,false,label)
      assert.ok(state.reading.every(a=>a==='start'),'source inline alignment '+label)
      for(const image of state.previews){assert.ok(Math.abs(image.ratio-1.6)<.01,label);assert.equal(image.radius,'16px',label);assert.equal(image.filter,'saturate(0.75)',label);assert.ok(image.src.startsWith('https://images.unsplash.com/'),label)}
      if(process.env.P2_SHOTS&&width!==320){fs.mkdirSync(process.env.P2_SHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.P2_SHOTS,`after-editorial-${width}-${theme}.png`),fullPage:true})}
    }
    await page.setViewportSize({width:320,height:900})
    const nav=page.locator('[data-site-breadcrumbs]')
    await nav.locator('a').last().focus()
    assert.ok(await nav.locator('a').evaluate(e=>e===document.activeElement),'parent link receives keyboard focus')
    assert.ok(await nav.evaluate(e=>e.scrollWidth<=e.clientWidth),'long parent label wraps without scrolling')
  }finally{await browser.close();await new Promise(resolve=>server.close(resolve))}
})
