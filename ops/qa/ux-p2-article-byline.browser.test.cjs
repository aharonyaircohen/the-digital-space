'use strict'
// Actual shared ArticleBody and all 29 imported articles; no database or remote writes.
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')

test('every article shows author and stored last-update date below the title in RTL and both themes', {timeout:90000}, async () => {
  const root=path.resolve(__dirname,'../..')
  const {articleSource}=await import('../../site/articles-source.ts')
  const posts=articleSource()
  assert.equal(posts.length,29)
  const built=await require('esbuild').build({absWorkingDir:root,
    stdin:{contents:`import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {ArticleBody} from './site/article-pages';export async function html(article){return renderToStaticMarkup(<div className="site-content"><main className="site-wrap article-main">{await ArticleBody({article})}</main></div>)}`,resolveDir:root,loader:'tsx'},
    bundle:true,write:false,platform:'node',format:'cjs',packages:'external',jsx:'automatic',loader:{'.css':'empty'},logLevel:'silent',
    plugins:[{name:'read-only-cms',setup(b){b.onLoad({filter:/site\/data\.ts$/},()=>({contents:'export const sitePayload=()=>({find:()=>{throw new Error("Unexpected CMS read")}});',loader:'js'}))}}]})
  const mod={exports:{}}
  new Function('module','exports','require',built.outputFiles[0].text)(mod,mod.exports,require)
  const pages=new Map()
  for(const post of posts)pages.set('/articles/'+post.post.wordpress_id,await mod.exports.html({title:post.title,topic:post.topic,body:post.html,publishedAt:'2020-01-02T03:04:05.000Z',updatedAt:'2026-12-16T10:20:30.000Z'}))
  const css=['app/tokens.css','site/site.css', 'site/article-image.css','site/articles.css'].map(p=>fs.readFileSync(path.join(root,p),'utf8')).join('\n')
  const server=http.createServer((req,res)=>{
    const font=/^\/courses\/masa-banishima\/(fonts\/journey-(?:sans|serif)(?:-latin)?\.woff2)$/.exec(req.url)
    if(font){res.setHeader('Content-Type','font/woff2');res.end(fs.readFileSync(path.join(root,'public/courses/masa-banishima',font[1])));return}
    res.setHeader('Content-Type','text/html; charset=utf-8')
    res.end(`<html lang="he" dir="rtl"><style>${css}</style><body>${pages.get(req.url)||'<main id="about"><h1>אני אהרון כהן.</h1></main>'}</body></html>`)
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  let browser
  try {
    browser=await require('playwright').chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
    const page=await browser.newPage({reducedMotion:'reduce',serviceWorkers:'block'})
    const origin=`http://127.0.0.1:${server.address().port}`
    await page.route('**/*',r=>new URL(r.request().url()).origin===origin&&r.request().method()==='GET'?r.continue():r.abort())
    for(const post of posts){
      await page.goto(origin+'/articles/'+post.post.wordpress_id)
      await page.evaluate(()=>document.fonts.ready)
      const byline=page.locator('article > header > .article-byline')
      assert.equal(await byline.count(),1)
      const author=byline.getByRole('link',{name:'אהרון כהן',exact:true})
      assert.equal(await author.getAttribute('href'),'/#about')
      assert.equal(await author.getAttribute('rel'),'author')
      assert.equal(await byline.locator('time').getAttribute('datetime'),'2026-12-16T10:20:30.000Z')
      assert.equal((await byline.textContent()).includes('עודכן לאחרונה: 2026-12-16'),true)
      assert.equal((await byline.textContent()).includes('2020-01-02'),false)
      for(const width of [320,390,1280])for(const theme of ['light','dark']){
        await page.setViewportSize({width,height:900})
        await page.evaluate(t=>{document.documentElement.removeAttribute('data-'+(t==='light'?'dark':'light'));document.documentElement.setAttribute('data-'+t,'')},theme)
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${post.post.wordpress_id} ${width} ${theme}`)
        const headingBox=await page.locator('#article-title').boundingBox()
        const bylineBox=await byline.boundingBox()
        assert.ok(bylineBox.y>=headingBox.y+headingBox.height)
        assert.ok(bylineBox.x>=0&&bylineBox.x+bylineBox.width<=width)
        await author.focus()
        assert.equal(await author.evaluate(e=>e.matches(':focus-visible')),true)
        const box=await author.boundingBox()
        assert.ok(box.width>=44&&box.height>=44)
        assert.equal(await byline.locator('time').evaluate(e=>getComputedStyle(e).direction),'ltr')
        if(process.env.UX2W_SHOTS&&width!==320&&post.post.wordpress_id===5007){fs.mkdirSync(process.env.UX2W_SHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.UX2W_SHOTS,`article-5007-${width}-${theme}.png`),fullPage:true})}
      }
    }
    await page.getByRole('link',{name:'אהרון כהן',exact:true}).click()
    assert.equal(new URL(page.url()).pathname,'/')
    assert.equal(new URL(page.url()).hash,'#about')
  }finally{await browser?.close();await new Promise(resolve=>server.close(resolve))}
})
