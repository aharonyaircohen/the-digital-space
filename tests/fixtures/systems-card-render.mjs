// Render the real homepage with published seed data; CMS I/O alone is replaced.
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {createRequire} from 'node:module'
const require = createRequire(import.meta.url)
const fixtureDir = path.dirname(fileURLToPath(import.meta.url))
export default async function systemsCardRender() {
  const root = path.resolve(fixtureDir, '../..')
  const built = await require('esbuild').build({absWorkingDir: root,
    stdin: {contents: `import React from 'react';import {renderToStaticMarkup} from 'react-dom/server';import {ContentPage} from './site/renderer';export async function html(){return renderToStaticMarkup(await ContentPage({path:'/'}))}`, resolveDir: root, loader: 'tsx'},
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', jsx: 'automatic', loader: {'.css': 'empty'}, logLevel: 'silent',
    plugins: [{name: 'read-only-home-seed', setup(b) {
      b.onLoad({filter: /site\/data\.ts$/}, () => ({contents: `
        import {homeSeed,catalogSeed} from './seed';import {buildSiteHome} from './home';
        export const loadSitePage=async()=>buildSiteHome(homeSeed,catalogSeed);
        export const loadCatalogEntries=async()=>[];export const loadLatestArticles=async()=>[];`, loader: 'ts'}))
      b.onLoad({filter: /site\/motion\.tsx$/}, () => ({contents: 'export const SiteMotion=()=>null', loader: 'js'}))
    }}]})
  const mod = {exports: {}}
  new Function('module', 'exports', 'require', built.outputFiles[0].text)(mod, mod.exports, require)
  return mod.exports.html()
}
