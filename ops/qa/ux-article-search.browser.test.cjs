'use strict'
// Real client, preview cards and source catalogue, hydrated over GET-only loopback fixtures.
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')

test('title search, category intersection, URL history, keyboard reset and axe in both themes', {timeout:120000}, async () => {
  const root=path.resolve(__dirname,'../..')
  const posts=(await import('../../site/articles-source.ts')).articleSource()
  const articles=posts.map(p=>({id:p.post.wordpress_id,sourceId:p.post.wordpress_id,title:p.title,topic:p.topic,publishedAt:'2026-01-01'}))
  assert.equal(articles.length,29)
  const topics=['מים','תודעה','תזונה','בריאות']
  const link={name:'fixture-link',setup(b){b.onResolve({filter:/^next\/link$/},()=>({path:'link',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:"import React from 'react';export default function Link({href,children,...rest}){return <a href={href} {...rest}>{children}</a>}",loader:'jsx',resolveDir:root}))}}
  const options={absWorkingDir:root,bundle:true,write:false,jsx:'automatic',loader:{'.css':'empty'},logLevel:'silent',plugins:[link]}
  const serverBuild=await require('esbuild').build({...options,stdin:{contents:"import React from 'react';import {renderToString} from 'react-dom/server';import {ArticleSearch} from './site/article-search';export const html=props=>renderToString(<ArticleSearch {...props}/>);",resolveDir:root,loader:'tsx'},platform:'node',format:'cjs',packages:'external'})
  const mod={exports:{}};new Function('module','exports','require',serverBuild.outputFiles[0].text)(mod,mod.exports,require)
  const clientBuild=await require('esbuild').build({...options,stdin:{contents:"import React from 'react';import {hydrateRoot} from 'react-dom/client';import {ArticleSearch} from './site/article-search';hydrateRoot(document.getElementById('search-root'),<ArticleSearch {...window.fixture}/>);",resolveDir:root,loader:'tsx'},platform:'browser',format:'iife',define:{'process.env.NODE_ENV':'"development"'}})
  const css=['app/tokens.css','site/site.css','site/articles.css','site/article-search.css'].map(p=>fs.readFileSync(path.join(root,p),'utf8')).join('\n')
  const server=http.createServer((req,res)=>{
    const url=new URL(req.url,'http://127.0.0.1')
    if(url.pathname==='/client.js'){res.setHeader('Content-Type','application/javascript');res.end(clientBuild.outputFiles[0].text);return}
    const font=/^\/courses\/masa-banishima\/(fonts\/journey-(?:sans|serif)(?:-latin)?\.woff2)$/.exec(url.pathname)
    if(font){res.setHeader('Content-Type','font/woff2');res.end(fs.readFileSync(path.join(root,'public/courses/masa-banishima',font[1])));return}
    const props={articles,topics,initialQuery:url.searchParams.get('q')||'',initialTopic:url.searchParams.get('topic')||undefined}
    res.setHeader('Content-Type','text/html; charset=utf-8')
    res.end(`<html lang="he" dir="rtl"><head><title>מאמרים</title><style>${css}</style></head><body><div class="site-content"><main class="site-wrap article-main"><h1>מאמרים</h1><div id="search-root">${mod.exports.html(props)}</div></main></div><script>window.fixture=${JSON.stringify(props).replace(/</g,'\\u003c')}</script><script src="/client.js"></script></body></html>`)
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  let browser
  try {
    browser=await require('playwright').chromium.launch(require('./browser-launch.cjs').chromiumLaunchOptions())
    const page=await browser.newPage({reducedMotion:'reduce',serviceWorkers:'block'})
    const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
    const origin=`http://127.0.0.1:${server.address().port}`
    await page.route('**/*',r=>new URL(r.request().url()).origin===origin&&r.request().method()==='GET'?r.continue():r.request().resourceType()==='image'?r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500"><rect width="800" height="500" fill="#596a58"/></svg>'}):r.abort())
    const input=page.getByRole('searchbox',{name:'חיפוש לפי כותרת'})
    const cards=page.locator('.article-list li')
    const count=async n=>{await page.waitForFunction(n=>document.querySelectorAll('.article-list li').length===n,n);assert.equal(await page.locator('[role=status]').textContent(),`מאמרים: ${n}`)}
    await page.goto(origin+'/articles')
    await count(29)
    // Real typing must preserve the separating space and match only article titles.
    const words=articles.find(a=>a.title.includes(' ')).title.split(' ').slice(0,2).join(' ')
    await input.pressSequentially(words)
    assert.equal(await input.inputValue(),words)
    await count(articles.filter(a=>a.title.includes(words)).length)
    await input.fill('מים')
    await count(articles.filter(a=>a.title.includes('מים')).length)
    for(const href of await page.locator('.article-topics a').evaluateAll(as=>as.map(a=>a.href)))assert.equal(new URL(href).searchParams.get('q'),'מים')
    const water=page.getByRole('link',{name:'מים',exact:true})
    await water.focus();await page.keyboard.press('Enter')
    await count(articles.filter(a=>a.title.includes('מים')&&a.topic==='מים').length)
    assert.equal(new URL(page.url()).searchParams.get('topic'),'מים')
    await page.goBack();await count(articles.filter(a=>a.title.includes('מים')).length)
    await page.goForward();await count(articles.filter(a=>a.title.includes('מים')&&a.topic==='מים').length)
    await page.reload();assert.equal(await input.inputValue(),'מים')
    assert.equal(await page.locator('.article-topics [aria-current]').textContent(),'מים')
    for(const width of [320,390,1280])for(const theme of ['light','dark']){
      await page.setViewportSize({width,height:900})
      await page.evaluate(t=>{document.documentElement.removeAttribute('data-'+(t==='light'?'dark':'light'));document.documentElement.setAttribute('data-'+t,'');return document.fonts.ready},theme)
      for(const empty of [false,true]){
        await input.fill(empty?'zzzz-no-title-match':'מים')
        const expected=empty?0:articles.filter(a=>a.title.includes('מים')&&a.topic==='מים').length
        await count(expected)
        assert.equal(await page.locator('.article-search-empty').count(),empty?1:0)
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
        await input.focus();assert.equal(await input.evaluate(e=>e.matches(':focus-visible')),true)
        const box=await input.boundingBox();assert.ok(box.height>=44&&box.x>=0&&box.x+box.width<=width)
        await page.keyboard.press('Tab')
        const reset=page.getByRole('button',{name:'ניקוי החיפוש'})
        assert.equal(await reset.evaluate(e=>e===document.activeElement&&e.matches(':focus-visible')),true)
        await page.addScriptTag({path:process.env.AXE_PATH||require.resolve('axe-core/axe.min.js')})
        const violations=await page.evaluate(async()=>(await window.axe.run(document)).violations.filter(v=>['serious','critical'].includes(v.impact)).map(v=>({id:v.id,targets:v.nodes.map(n=>n.target)})))
        assert.deepEqual(violations,[],`${width} ${theme} empty=${empty}`)
        if(process.env.UX3W_SHOTS&&width!==320){fs.mkdirSync(process.env.UX3W_SHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.UX3W_SHOTS,`article-search-${width}-${theme}-${empty?'empty':'results'}.png`),fullPage:true})}
        await page.keyboard.press('Enter')
        await count(13)
        assert.equal(await input.evaluate(e=>e===document.activeElement),true)
        assert.equal(new URL(page.url()).searchParams.has('q'),false)
        assert.equal(new URL(page.url()).searchParams.get('topic'),'מים')
      }
    }
    await input.focus();await page.keyboard.press('Tab')
    assert.equal(await cards.first().locator('a').evaluate(e=>e===document.activeElement),true)
    const href=await cards.first().locator('a').getAttribute('href')
    await Promise.all([page.waitForURL(url=>url.pathname===href),page.keyboard.press('Enter')]);assert.equal(new URL(page.url()).pathname,href)
    assert.deepEqual(errors,[])
  } finally {await browser?.close();await new Promise(resolve=>server.close(resolve))}
})
