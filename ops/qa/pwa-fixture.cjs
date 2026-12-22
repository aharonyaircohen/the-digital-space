'use strict'
const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')

// Real public footer/provider, isolated from CMS data. Browser/OS capabilities
// are synthesized by tests; these screenshots do not certify native install.
async function startFixture(port = 0) {
  const root = path.resolve(__dirname, '../..')
  const build = await require('esbuild').build({
    absWorkingDir: root,
    stdin: {contents: `import React from 'react';import {createRoot} from 'react-dom/client';import {LearnerTheme} from './app/(learner)/_components/learner-theme';import {InstallProvider} from './pwa/install-provider';import {SiteHeader} from './app/(learner)/_components/site-header';import {SiteFooter} from './app/(learner)/_components/site-footer';createRoot(document.getElementById('root')).render(<LearnerTheme><InstallProvider><SiteHeader signedIn={false} links={[]}/><main style={{minHeight:'45vh',padding:24}}><h1>המרחב הדיגיטלי</h1></main><SiteFooter/></InstallProvider></LearnerTheme>);`, resolveDir: root, loader: 'tsx'},
    bundle: true, write: false, platform: 'browser', jsx: 'automatic', loader: {'.css':'empty'},
    alias: {'next/navigation': path.join(root, 'tests/next-navigation-mock.mjs'), 'next/link': path.join(root, 'tests/next-navigation-mock.mjs')},
    define: {'process.env.NODE_ENV': '"test"'}, logLevel: 'silent',
  })
  let version = 1
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://fixture').pathname
    if (pathname === '/__worker-release' && req.method === 'POST') {version++;res.end('ok');return}
    if (pathname === '/fixture.js') {res.setHeader('Content-Type','application/javascript');res.end(build.outputFiles[0].contents);return}
    if (pathname === '/sw.js') {
      res.setHeader('Cache-Control','no-cache, no-store, must-revalidate');res.setHeader('Content-Type','application/javascript')
      res.end(fs.readFileSync(path.join(root,'public/sw.js'),'utf8')+`\n/* fixture release ${version} */`);return
    }
    const asset = path.resolve(root, 'public', '.' + pathname)
    if(asset.startsWith(path.join(root,'public')+path.sep) && fs.existsSync(asset) && fs.statSync(asset).isFile()) {
      res.setHeader('Content-Type',pathname.endsWith('.webmanifest')?'application/manifest+json':pathname.endsWith('.png')?'image/png':pathname.endsWith('.svg')?'image/svg+xml':'application/octet-stream')
      res.end(fs.readFileSync(asset));return
    }
    if(pathname.startsWith('/api/')) {res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type','application/json');res.end('{"fixture":"private-session"}');return}
    res.setHeader('Content-Type','text/html');res.setHeader('Cache-Control','no-store')
    const admin=pathname.startsWith('/admin'),gate=pathname.startsWith('/_staging-gate')
    res.end(`<!doctype html><html lang="he" dir="rtl"><head>${admin||gate?'':'<link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png"><meta name="theme-color" content="#090c1c">'}<style>${fs.readFileSync(path.join(root,'app/tokens.css'),'utf8')+fs.readFileSync(path.join(root,'site/brand-footer.css'),'utf8')}</style></head><body>${admin||gate?'<main>Excluded fixture</main>':'<div id="root"></div><script>window.__U2_PATHNAME='+JSON.stringify(pathname)+'</script><script src="/fixture.js"></script>'}</body></html>`)
  })
  await new Promise(resolve=>server.listen(port,'127.0.0.1',resolve))
  return {url:`http://127.0.0.1:${server.address().port}`,close:()=>new Promise(resolve=>server.close(resolve))}
}
module.exports={startFixture}
