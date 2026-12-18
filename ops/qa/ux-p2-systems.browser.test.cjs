'use strict'
// Real ContentPage with a legacy persisted CMS hero; loopback GETs only.
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')

test('systems hero opens the manual directly in RTL and both themes', {timeout:90000}, async () => {
  const root = path.resolve(__dirname, '../..')
  const built = await require('esbuild').build({absWorkingDir:root,
    stdin:{contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {ContentPage} from './site/renderer';export async function html(){return renderToStaticMarkup(await ContentPage({path:'/systems'}))}`,resolveDir:root,loader:'tsx'},
    bundle:true,write:false,platform:'node',format:'cjs',packages:'external',jsx:'automatic',loader:{'.css':'empty'},logLevel:'silent',
    plugins:[{name:'read-only-cms',setup(b){
      b.onLoad({filter:/site\/data\.ts$/},()=>({contents:`export const loadSitePage=()=>({sections:[{id:'hero',type:'hero',title:'מערכות',primaryLabel:'לפתוח את המדריך',primaryHref:'#guides',secondaryLabel:'מים',secondaryHref:'/water'},{id:'guides',type:'cards',anchor:'guides',title:'מערכות ומדריכים',entries:[]}]});export const loadCatalogEntries=()=>[];export const loadLatestArticles=()=>[];`,loader:'js'}))
      b.onLoad({filter:/site\/motion\.tsx$/},()=>({contents:'export const SiteMotion=()=>null;',loader:'js'}))
    }}]})
  const mod={exports:{}}
  new Function('module','exports','require',built.outputFiles[0].text)(mod,mod.exports,require)
  const html=await mod.exports.html()
  const css=['app/tokens.css','site/site.css', 'site/article-image.css'].map(p=>fs.readFileSync(path.join(root,p),'utf8')).join('\n')
  const server=http.createServer((req,res)=>{
    const font=/^\/courses\/masa-banishima\/(fonts\/journey-(?:sans|serif)(?:-latin)?\.woff2)$/.exec(req.url)
    if(font){res.setHeader('Content-Type','font/woff2');res.end(fs.readFileSync(path.join(root,'public/courses/masa-banishima',font[1])));return}
    res.setHeader('Content-Type','text/html; charset=utf-8')
    res.end(`<html lang="he" dir="rtl"><style>${css}</style><body>${req.url==='/systems/manual-ro-vortex'?'<main><h1>מדריך</h1></main>':html}</body></html>`)
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  let browser
  try {
    browser=await require('playwright').chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
    const page=await browser.newPage({reducedMotion:'reduce',serviceWorkers:'block'})
    const origin=`http://127.0.0.1:${server.address().port}`
    await page.route('**/*',r=>new URL(r.request().url()).origin===origin&&r.request().method()==='GET'?r.continue():r.abort())
    for(const width of [320,390,1280])for(const theme of ['light','dark']){
      await page.setViewportSize({width,height:900})
      await page.goto(origin+'/systems')
      await page.evaluate(t=>{document.documentElement.setAttribute('data-'+t,'');return document.fonts.ready},theme)
      const action=page.getByRole('link',{name:'לפתוח את המדריך'})
      assert.equal(await action.getAttribute('href'),'/systems/manual-ro-vortex')
      assert.equal(await page.getByRole('link',{name:'מים',exact:true}).getAttribute('href'),'/water')
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
      await action.focus()
      assert.equal(await action.evaluate(e=>e.matches(':focus-visible')),true)
      const box=await action.boundingBox()
      assert.ok(box.width>=44&&box.height>=44&&box.x>=0&&box.x+box.width<=width)
      if(process.env.UX2W_SHOTS&&width!==320){fs.mkdirSync(process.env.UX2W_SHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.UX2W_SHOTS,`systems-${width}-${theme}.png`),fullPage:true})}
      await action.click()
      assert.equal(new URL(page.url()).pathname,'/systems/manual-ro-vortex')
      assert.equal(new URL(page.url()).hash,'')
    }
  }finally{await browser?.close();await new Promise(resolve=>server.close(resolve))}
})
