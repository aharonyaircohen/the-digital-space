'use strict'
// Real P3 components and published seed copy; loopback-only, no database or sending.
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const http=require('node:http')
const {inspectUsability}=require('./visual-pr-gate.cjs')

test('P3 navigation, credits, unique home photos, 404 and mobile title punctuation', {timeout:90000}, async()=>{
  const root=path.resolve(__dirname,'../..')
  const seed=fs.readFileSync(path.join(root,'site/seed.ts'),'utf8')
  const home=seed.slice(seed.indexOf('const mountain ='),seed.indexOf('export const waterSeed')).replace('export const homeSeed: PageData','const homeSeed')
  const catalog=seed.slice(seed.indexOf('export const catalogMetadataSeed'),seed.indexOf('export const systemSeeds')).replaceAll('export const','const').replace(': PageData','')
  const title=JSON.parse(fs.readFileSync(path.join(root,'content/articles/posts/5007-no-distilled-water-in-nature-myth/metadata.json'),'utf8')).title
  const noData={name:'no-db',setup(b){b.onLoad({filter:/site\/data\.ts$/},()=>({contents:`import {buildSiteHome,homeCatalogEntries} from './home';import {homeCopy} from './home-about-copy';import {approvedPublicCopy} from './approved-public-copy';import {chronicDehydrationCopy as seriesCopy} from './chronic-dehydration-draft-copy';import {chronicDehydrationEntry} from '../courses/chronic-dehydration-policy';${home}\n${catalog}\nexport const loadSitePage=()=>buildSiteHome(homeSeed,catalogSeed);export const loadCatalogEntries=()=>homeCatalogEntries(catalogMetadataSeed.map(c=>({...c,body:c.description,linkLabel:c.buttonLabel,status:c.display==='open'?'open':'upcoming'})));export const loadLatestArticles=()=>[];export const sitePayload=()=>null;`,loader:'ts',resolveDir:path.join(root,'site')}));b.onLoad({filter:/site\/motion\.tsx$/},()=>({contents:'export const SiteMotion=()=>null;',loader:'js'}))}}
  const serverBuild=await require('esbuild').build({absWorkingDir:root,stdin:{contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {ContentPage} from './site/renderer';export const home=async()=>renderToStaticMarkup(await ContentPage({path:'/'}));`,resolveDir:root,loader:'tsx'},bundle:true,write:false,platform:'node',format:'cjs',packages:'external',jsx:'automatic',loader:{'.css':'empty'},plugins:[noData],logLevel:'silent'})
  const mod={exports:{}};new Function('module','exports','require',serverBuild.outputFiles[0].text)(mod,mod.exports,require)
  const homeHTML=await mod.exports.home()
  const built=await require('esbuild').build({absWorkingDir:root,stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {LearnerTheme} from './app/(learner)/_components/learner-theme';import {SiteHeader} from './app/(learner)/_components/site-header';import {NotFoundContent} from './app/(learner)/_components/not-found-content';import {ArticleTitle} from './site/article-title';globalThis.__U2_PATHNAME='/courses/masa-banishima';const view=new URLSearchParams(location.search).get('view');createRoot(document.getElementById('root')).render(<LearnerTheme><SiteHeader/>{view==='home'?<div dangerouslySetInnerHTML={{__html:${JSON.stringify(homeHTML)}}}/>:view.startsWith('404')?<main id="learner-main" style={{padding:24}}><NotFoundContent title="העמוד לא נמצא" subtitle="ייתכן שהקישור שגוי או שהעמוד הועבר." href="/" label="לעמוד הבית" signedIn={view==='404-signed'}/></main>:<main id="learner-main" className="site-content"><div className="site-wrap article-main">{${JSON.stringify([title,'סיום ״','בדיקה (סיום)!','ללא סימן'])}.map((title,i)=><h1 key={i}><ArticleTitle title={title}/></h1>)}</div></main>}</LearnerTheme>);`,resolveDir:root,loader:'tsx'},bundle:true,write:false,platform:'browser',jsx:'automatic',loader:{'.css':'empty'},alias:{'next/navigation':path.join(root,'tests/next-navigation-mock.mjs'),'next/link':path.join(root,'tests/next-navigation-mock.mjs')},define:{'process.env.NODE_ENV':'"test"'},logLevel:'silent'})
  const css=['app/tokens.css','site/site.css', 'site/article-image.css','site/articles.css','site/home-canonical.css'].map(p=>fs.readFileSync(path.join(root,p),'utf8')).join('\n')
  const server=http.createServer((req,res)=>{
    const asset=/^\/courses\/masa-banishima\/(mark\.svg|fonts\/journey-(?:serif|sans)(?:-latin)?\.woff2)$/.exec(req.url)
    if(asset){res.setHeader('Content-Type',asset[1].endsWith('svg')?'image/svg+xml':'font/woff2');res.end(fs.readFileSync(path.join(root,'public/courses/masa-banishima',asset[1])))}
    else if(req.url==='/fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(built.outputFiles[0].contents)}
    else{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(`<html lang="he" dir="rtl"><style>${css}</style><body><div id="root"></div><script src="/fixture.js"></script></body></html>`)}
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const browser=await require('playwright').chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
  try{
    const page=await browser.newPage({reducedMotion:'reduce'})
    await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort())
    for(const view of ['home','404','404-signed','article']){
      await page.goto(`http://127.0.0.1:${server.address().port}/?view=${view}`)
      await page.locator('[data-site-header]').waitFor()
      await page.evaluate(()=>document.fonts.ready)
      for(const width of [320,390,1280])for(const theme of ['light','dark']){
        await page.setViewportSize({width,height:900})
        await page.evaluate(t=>{document.documentElement.removeAttribute('data-'+(t==='dark'?'light':'dark'));document.documentElement.setAttribute('data-'+t,'')},theme)
        const label=`${view} ${width} ${theme}`
        const state=await page.evaluate(inspectUsability)
        assert.equal(state.overflow,false,label+' overflow')
        assert.deepEqual(state.tinyText,[],label+' 12px minimum')
        assert.deepEqual(state.tapTargets,[],label+' 44px targets')
        if(width===1280){
          const nav=page.locator('[data-site-header] nav')
          assert.equal(await nav.locator('[aria-current="page"]').count(),1,label+' one active route')
          assert.equal(await nav.locator('[aria-current="page"]').getAttribute('href'),'/courses/masa-banishima')
          const styles=await nav.locator('a').evaluateAll(es=>es.map(e=>({decoration:getComputedStyle(e).textDecorationLine,indicator:getComputedStyle(e,'::after').height,current:e.hasAttribute('aria-current')})))
          assert.ok(styles.every(s=>s.decoration==='none'),label+' no plain underlines')
          assert.equal(styles.find(s=>s.current).indicator,'3px',label+' active indicator')
        }else{
          assert.ok(await page.locator('[data-site-header]').evaluate(e=>e.getBoundingClientRect().height<80),label+' single row')
          assert.equal(await page.getByRole('button',{name:'תפריט ניווט',exact:true}).isVisible(),true)
        }
        if(view==='home'){
          const images=await page.locator('main img').evaluateAll(es=>es.map(e=>e.getAttribute('src').split(/[?#]/)[0]))
          assert.equal(new Set(images).size,images.length,label+' unique photography')
          assert.equal(images.filter(s=>s.includes('photo-1441974231531')).length,1,label+' restored domain forest photo')
          assert.equal(await page.locator('#catalog .site-course-card h3').count(),2,label+' complete catalog titles')
          assert.equal(await page.locator('#catalog .site-card-top svg').count(),2,label+' existing course icons')
          assert.deepEqual(await page.locator('#catalog .site-course-status').allTextContents(),[...catalog.match(/statusLabel: '([^']+)'/g).map(s=>s.slice(14,-1)),require('../../site/chronic-dehydration-draft-copy.ts').chronicDehydrationCopy['card.statusLabel']],label+' source status labels')
          assert.equal(await page.locator('#explore .site-card-photo img').count(),3,label+' restored domain photo cards')
          const expected=require('../../tests/home-about-expected.cjs')(root)
          assert.deepEqual(await page.locator('#catalog .site-card p').allInnerTexts(),expected.catalog.descriptions.map(text=>text.replace(/\*\*(.+?)\*\*/g,'$1')),label+' full course descriptions')
          assert.equal(await page.locator('#catalog .site-course-action a').count(),2,label+' per-card actions')
          const formats=await page.locator('#catalog .site-course-details > span:last-child').allInnerTexts()
          assert.equal(formats.length,2);assert.ok(formats.every(format=>format.trim()),label+' course formats')
          const credits=await page.locator('.site-image-credit,.site-card-photo small').evaluateAll(es=>es.map(e=>({size:parseFloat(getComputedStyle(e).fontSize),ink:getComputedStyle(e).color,bg:getComputedStyle(e).backgroundColor})))
          assert.ok(credits.length>0&&credits.every(c=>c.size>=12&&c.ink==='rgb(255, 255, 255)'&&c.bg!=='rgba(0, 0, 0, 0)'),label+' readable credits')
        }
        if(view.startsWith('404')){
          assert.equal(await page.locator('.site-not-found .site-button[href="/learn"]').count(),view==='404-signed'?1:0,label+' authenticated course action')
          assert.equal(await page.locator('.site-not-found .site-button').first().getAttribute('href'),'/')
          assert.equal(await page.locator('.site-not-found-links a').count(),5,label+' complete wayfinding')
          assert.equal(await page.locator('.site-not-found .site-button').first().evaluate(e=>getComputedStyle(e).backgroundColor),theme==='dark'?'rgb(251, 191, 36)':'rgb(245, 158, 11)',label+' primary gold CTA')
        }
        if(view==='article'){
          assert.equal(await page.locator('.article-main h1').first().textContent(),title,label+' unchanged copy')
          const endings=await page.locator('.article-title-ending').evaluateAll(es=>es.map(e=>({rects:e.getClientRects().length,wrap:getComputedStyle(e).whiteSpace,text:e.textContent})))
          assert.ok(endings.length>=3&&endings.every(e=>e.rects===1&&e.wrap==='nowrap'&&/\p{L}/u.test(e.text)),label+' punctuation shares word line')
        }
        if(process.env.P3_SHOTS&&width!==320){fs.mkdirSync(process.env.P3_SHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.P3_SHOTS,`after-${view}-${width}-${theme}.png`),fullPage:true})}
      }
    }
  }finally{await browser.close();await new Promise(resolve=>server.close(resolve))}
})
