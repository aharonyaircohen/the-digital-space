import {createRequire} from 'node:module'
import {build} from 'esbuild'
const require = createRequire(import.meta.url)
/** Real renderers; only database access and unrelated animation are inert. */
export async function linkFixture() {
  const built = await build({entryPoints: ['tests/external-links-render-fixture.tsx'], bundle: true, write: false, platform: 'node', format: 'cjs', external: ['react', 'react-dom', 'react/jsx-runtime', '@payloadcms/*', 'payload', 'sanitize-html', 'next/*', '@aws-sdk/*', 'pg', 'drizzle-orm/*', 'sharp'], jsx: 'automatic', loader: {'.css':'empty'},
    define: {'process.env.NEXT_PUBLIC_LINK_ORIGIN': JSON.stringify('https://fixture.example.invalid')},
    plugins: [{name: 'read-only-link-fixture', setup(b) {
      b.onLoad({filter: /site\/seo-content\.ts$/}, () => ({contents: `export const offeringMetadata=async()=>({});export const loadPublicOffering=async()=>({course:{title:'Link fixture',landing:{sections:[],faqs:[],whatsAppUrl:'https://wa.me/123456789'}},offering:{state:'open',cta:globalThis.__LINK_FIXTURE_CTA}});`,loader:'js'}))
      b.onLoad({filter: /site\/data\.ts$/}, () => ({contents: 'export const loadCatalogEntries=async()=>[];export const loadLatestArticles=async()=>[];export const loadSitePage=async()=>null;',loader:'js'}))
      b.onLoad({filter: /site\/articles-source\.ts$/}, () => ({contents: 'export const articleSource=()=>[];',loader:'js'}))
      b.onLoad({filter: /site\/motion\.tsx$/}, () => ({contents: 'export const SiteMotion=()=>null',loader:'js'}))
    }}]})
  const mod = {exports:{}}
  new Function('module','exports','require',built.outputFiles[0].text)(mod,mod.exports,require)
  return mod.exports
}
