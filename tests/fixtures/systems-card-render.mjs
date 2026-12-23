// Render real public pages with seeded or legacy CMS media; CMS I/O alone is replaced.
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {createRequire} from 'node:module'
const require = createRequire(import.meta.url)
const fixtureDir = path.dirname(fileURLToPath(import.meta.url))
export default async function systemsCardRender(pagePath = '/', {legacyImage = false} = {}) {
  const root = path.resolve(fixtureDir, '../..')
  const built = await require('esbuild').build({absWorkingDir: root,
    stdin: {contents: `import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {ContentPage} from './site/renderer';export async function html(){return renderToStaticMarkup(await ContentPage({path:${JSON.stringify(pagePath)}}))}`, resolveDir: root, loader: 'tsx'},
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', jsx: 'automatic', loader: {'.css': 'empty'}, logLevel: 'silent',
    plugins: [{name: 'read-only-site-seed', setup(b) {
      b.onLoad({filter: /site\/data\.ts$/}, () => ({contents: `
        import {homeSeed,catalogSeed,systemSeeds} from './seed';import {buildSiteHome} from './home';
        import {buildSystemsPage} from './systems';import {approvedSitePage} from './page-copy';
        export const loadSitePage=async(path)=>{
          const page = path === '/systems' ? buildSystemsPage(homeSeed,catalogSeed,systemSeeds[0].title) : buildSiteHome(homeSeed,catalogSeed);
          if (path === '/systems' && ${JSON.stringify(legacyImage)}) {
            const entry = page.sections.find(s=>s.anchor==='guides').entries[0];
            const water = homeSeed.sections.find(s=>s.anchor==='explore').entries.find(e=>e.icon==='water');
            Object.assign(entry,{image:water.image,imageAlt:water.imageAlt,imageCredit:water.imageCredit});
          }
          return approvedSitePage(path,page);
        };
        export const loadCatalogEntries=async()=>[];export const loadLatestArticles=async()=>[];`, loader: 'ts'}))
      b.onLoad({filter: /site\/motion\.tsx$/}, () => ({contents: 'export const SiteMotion=()=>null', loader: 'js'}))
    }}]})
  const mod = {exports: {}}
  new Function('module', 'exports', 'require', built.outputFiles[0].text)(mod, mod.exports, require)
  return mod.exports.html()
}
