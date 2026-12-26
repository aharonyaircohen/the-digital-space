'use strict'
// Real public loader/route/renderer. Only CMS/auth/config reads are synthetic.
/* eslint-disable @typescript-eslint/no-require-imports -- Shared Node fixture for unit and browser tests. */
const path = require('node:path')
const fs = require('node:fs')
const {createHash} = require('node:crypto')
const root = path.resolve(__dirname, '..')
const baselineRef = 'd21db3785ccd9eb98147b8645820e998ea425c16'
const aliases = {'next/navigation': path.join(root, 'tests/next-navigation-mock.mjs'), 'next/link': path.join(root, 'tests/next-navigation-mock.mjs')}
const shell = `import React from 'react';
import {SiteHeader} from './app/(learner)/_components/site-header';
import {SiteFooter} from './app/(learner)/_components/site-footer';
import {LearnerTheme} from './app/(learner)/_components/learner-theme';
import {SiteMotion} from './site/motion';
export function Shell({main,signedIn=false}){return <LearnerTheme><SiteHeader signedIn={signedIn}/><div dangerouslySetInnerHTML={{__html:main}}/><SiteFooter/><SiteMotion home/></LearnerTheme>}`
// Exact archived develop sources keep baseline rendering valid in shallow CI checkouts.
function baselineSource(relative) {
  const folder=path.join(root,'tests/fixtures/home-digital-space-baseline')
  const provenance=JSON.parse(fs.readFileSync(path.join(folder,'provenance.json'),'utf8'))
  const name=path.basename(relative)+'.txt',source=fs.readFileSync(path.join(folder,name))
  if(provenance.commit!==baselineRef || createHash('sha256').update(source).digest('hex')!==provenance.sha256[name]) throw new Error('baseline provenance mismatch')
  return source.toString('utf8')
}
function plugins(baseline = false, client = false) {
  return [{name: 'read-only-home-fixture', setup(build) {
    build.onResolve({filter: /^@payload-config$/}, () => ({path: 'fixture-config', namespace: 'fixture'}))
    build.onLoad({filter: /.*/, namespace: 'fixture'}, () => ({contents: 'export default {};', loader: 'js'}))
    build.onLoad({filter: /learner-data\.ts$/}, () => ({contents: 'export const readLearnerAuth=async()=>({user:globalThis.__homeUser});', loader: 'js'}))
    build.onLoad({filter: /auth\/learner-logout\.ts$/}, () => ({contents: 'export const logoutLearner=()=>{throw new Error("fixture is read-only")};', loader: 'js'}))
    if (client) return
    if (baseline) build.onLoad({filter: /\.(tsx?|css)$/}, args => {
      const relative = path.relative(root, args.path)
      if (!['site/home.ts', 'site/home-about-copy.ts', 'site/renderer.tsx'].includes(relative)) return
      return {contents: baselineSource(relative), loader: relative.endsWith('tsx') ? 'tsx' : 'ts'}
    })
  }}]
}
function evaluate(code) {
  const mod = {exports: {}}
  new Function('module','exports','require', code)(mod, mod.exports, name => {
    if (name === 'payload') return {getPayload: async () => globalThis.__homePayload}
    if (name === 'next/server') return {connection: async () => {}}
    const value = require(name)
    return name.startsWith('@mui/') && value.default ? value.default : value
  })
  return mod.exports
}
async function createHomeRenderer({baseline = false} = {}) {
  const built = await require('esbuild').build({absWorkingDir: root, stdin: {resolveDir: root, loader: 'tsx', contents: `
    import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';
    import Home from './app/(learner)/page';import {ContentPage} from './site/renderer';
    import {loadSitePage,loadCatalogEntries,loadLatestArticles} from './site/data';import {homeSeed,catalogSeed,catalogMetadataSeed} from './site/seed';
    import {buildSiteHome} from './site/home';${shell}
    const page=structuredClone(buildSiteHome(homeSeed,catalogSeed));
    page.sections=page.sections.filter(s=>!['space-key','space-guidance','space-play'].includes(s.anchor));
    page.sections[0]={...page.sections[0],title:'Old published heading',body:'Old published subtitle',eyebrow:'Old published eyebrow',note:'Old published note'};
    const trailing=structuredClone(homeSeed.sections.find(s=>s.signup?.enabled));
    if(trailing){trailing.id='fixture-updates';trailing.anchor='fixture-updates';page.sections.push(trailing)}
    page.sections.push({id:'fixture-editorial',type:'richText',anchor:'fixture-editorial',title:'Existing editorial',body:'Existing source-owned text',unknown:{retained:true}});
    export const input=page;
    export async function render({viewer='guest',route='/',notice,missing=false,empty=false,courseCount,courseTitle,articleCount=1,articleHero,articleTitle='Existing article title'}={}){
      globalThis.__U2_PATHNAME=route;
      globalThis.__homeUser=viewer==='learner'?{role:'learner'}:viewer==='disabled'?{role:'learner',disabled:true}:viewer==='admin'?{role:'admin'}:null;
      globalThis.__homePayload={find:async q=>({docs:q.collection==='site-pages'?(missing?[]:[structuredClone(page)]):q.collection==='courses'?(empty?[]:Array.from({length:courseCount ?? catalogMetadataSeed.length},(_,i)=>({id:900+i,catalog:{...catalogMetadataSeed[i%catalogMetadataSeed.length],...(courseTitle?{title:courseTitle}:{})}}))):q.collection==='site-articles'?(empty?[]:Array.from({length:articleCount},(_,i)=>({sourceId:901+i,title:articleTitle,topic:'מים',body:'Existing article body',hero:articleHero===undefined?{mimeType:'image/png',url:'/courses/masa-banishima/mark.svg'}:articleHero}))):[]})};
      const search=notice?{[notice]:'fixture-updates'}:{};
      let element=route==='/'?await Home({searchParams:Promise.resolve(search)}):null;
      const content=element?await element.type(element.props):await ContentPage({path:route,search,signedIn:viewer==='learner'});
      const main=renderToStaticMarkup(content);
      return {main,html:renderToStaticMarkup(<Shell main={main} signedIn={viewer==='learner'}/>),loaded:await loadSitePage(route),sources:{catalog:await loadCatalogEntries('/'),articles:await loadLatestArticles()}};
    }`},
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', jsx: 'automatic', loader: {'.css': 'empty'}, logLevel: 'silent', alias: aliases, plugins: plugins(baseline)})
  return evaluate(built.outputFiles[0].text)
}
async function browserClient() {
  const built = await require('esbuild').build({absWorkingDir: root, stdin: {resolveDir: root, loader: 'tsx', contents: `import {createRoot,hydrateRoot} from 'react-dom/client';import {ArticleImage} from './site/article-image';${shell}
    globalThis.__U2_PATHNAME='/';const data=JSON.parse(document.getElementById('home-props').textContent);
    createRoot(document.getElementById('app')).render(<Shell {...data}/>);
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      const imageRoots=[];for(const frame of document.querySelectorAll('.article-image')){
        const img=frame.querySelector('img');imageRoots.push(hydrateRoot(frame.parentElement,<ArticleImage src={img?.getAttribute('src') || ''} alt={img?.getAttribute('alt') || ''} variant="compact"/>));
      }
      globalThis.__replaceHomeCover=src=>imageRoots[0].render(<ArticleImage src={src} variant="compact"/>);document.documentElement.dataset.hydrated='true';
    }));`},
    bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', loader: {'.css': 'empty'}, logLevel: 'silent', alias: aliases, plugins: plugins(false, true), define: {'process.env.NODE_ENV': '"production"'}})
  return built.outputFiles[0].text
}
module.exports = {createHomeRenderer, browserClient, baselineRef}
