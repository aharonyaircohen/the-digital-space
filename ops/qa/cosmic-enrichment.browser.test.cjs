'use strict'
// Offline acceptance uses the real SectionRenderer, CSS and local fonts. No CMS,
// submissions, playback or external navigation. Writer evidence is not review.
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {createRequire} = require('node:module')
const {chromium} = require('playwright')
const {chromiumLaunchOptions} = require('./browser-launch.cjs')
const {captureMaskedScreenshot} = require('./visual-baseline-masking.cjs')
const root = path.resolve(process.env.PALETTE_REPO || path.join(__dirname, '../..'))
const requireRepo = createRequire(path.join(root, 'package.json'))
const React = requireRepo('react')
const {renderToStaticMarkup} = requireRepo('react-dom/server')
const {buildSync} = requireRepo('esbuild')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')
// Bundle the presentation owner with inert adapters for unrelated data/navigation.
// Local presentation helpers remain real; only server/client side effects are stubbed.
const source = read('site/renderer.tsx')
  .replace(/^import .* from '\.\/data'$/m, 'const loadCatalogEntries = async () => []; const loadLatestArticles = async () => []; const loadSitePage = async () => null')
  .replace(/^import .* from '\.\/motion'$/m, 'const SiteMotion = () => null')
  .replace(/^import .* from 'next\/navigation'$/m, 'const notFound = () => { throw new Error("not found") }')
const bundled = buildSync({stdin: {contents: source, resolveDir: path.join(root, 'site'), loader: 'tsx'}, bundle: true, platform: 'node', format: 'cjs', jsx: 'automatic', write: false, loader: {'.css':'empty'}, external: ['react','react-dom','react/jsx-runtime']}).outputFiles[0].text
const moduleObject = {exports:{}}
new Function('require','module','exports',bundled)(requireRepo,moduleObject,moduleObject.exports)
const {SectionRenderer} = moduleObject.exports
// A domain-like icon on editorial content must not turn it into a pillar.
for (const section of [{type:'cards',title:'Example',note:'source:articles',entries:[{title:'Example',icon:'water'}]}, {type:'cards',title:'Example',entries:[{title:'Example',icon:'register'}]}]) {
  const markup = renderToStaticMarkup(React.createElement(SectionRenderer,{section,path:'/'}))
  assert.doesNotMatch(markup,/data-domain=|site-domain-pill/)
}
const entries = ['breath','water','system'].map((icon,i) => ({icon,title:['נשימה','מים','מערכות'][i],body:'דוגמה',href:'#example',linkLabel:'דוגמה'}))
const sections = [
  {type:'cards',title:'דוגמה',entries},
  {type:'steps',title:'דוגמה',entries:[]},
  {type:'richText',title:'דוגמה',body:'דוגמה',eyebrow:'דוגמה',note:'דוגמה',primaryHref:'#example',primaryLabel:'דוגמה',secondaryHref:'#example',secondaryLabel:'דוגמה'},
  {type:'stats',title:'דוגמה',entries:entries.map(e=>({...e,before:3,after:8})),primaryLabel:'דוגמה',secondaryLabel:'דוגמה'},
  {type:'cta',title:'דוגמה',body:'דוגמה',eyebrow:'דוגמה',signup:{enabled:true,nameLabel:'דוגמה',emailLabel:'דוגמה',consentLabel:'דוגמה',submitLabel:'דוגמה'}},
]
const sectionHTML = renderToStaticMarkup(React.createElement('main',{className:'site-content'},sections.map((s,i)=>React.createElement(SectionRenderer,{key:i,section:{...s,id:String(i)},path:'/'}))))
const html = sectionHTML.replace('</main>', '<nav class="article-topics"><a href="#example">דוגמה</a><a href="#example">דוגמה</a></nav></main>')
function contrast(a,b) {
  const lum = c => {
    const channels=c.match(/[\d.]+/g).slice(0,3).map(Number)
    const v=channels.map(x=>{if(!c.startsWith('color(srgb')) x/=255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4})
    return v[0]*.2126+v[1]*.7152+v[2]*.0722
  }
  const v=[lum(a),lum(b)].sort((x,y)=>x-y)
  return (v[1]+.05)/(v[0]+.05)
}
test('enriched real sections retain RTL geometry and AA text at 390/1280 light/dark', {timeout:60000},async()=>{
  const browser=await chromium.launch(chromiumLaunchOptions())
  try {
    for(const width of [390,1280]) for(const theme of ['light','dark']) for(const offset of [0,1]) {
      const context=await browser.newContext({viewport:{width,height:900},colorScheme:theme,reducedMotion:'reduce'})
      try {
        await context.route('**/*',route=>route.abort())
        const page=await context.newPage()
        const tokens=read('app/tokens.css').replace(/url\(\/courses\/masa-banishima\/fonts\/([^)]*)\)/g,(_,name)=>`url(data:font/woff2;base64,${fs.readFileSync(path.join(root,'public/courses/masa-banishima/fonts',name)).toString('base64')})`)
        await page.setContent(`<html lang="he" dir="rtl" data-${theme}><style>${tokens}\n${read('site/site.css')}\n${read('site/articles.css')}\nbody{margin:0}</style><body>${offset ? html.replace('<main class="site-content">', '<main class="site-content"><section></section>') : html}</body></html>`)
        await page.evaluate(()=>document.fonts.ready)
        assert.equal(await page.locator('.site-domain-pill').count(),3)
        assert.deepEqual(await page.locator('.site-domain-pill').allTextContents(),['נשימה','מים','מערכות'])
        const colors=await page.locator('.site-domain-pill').evaluateAll(nodes=>nodes.map(el=>getComputedStyle(el).color))
        assert.equal(new Set(colors).size,3,'each pillar has its own signature')
        const errors=await page.evaluate(()=>{
          const failures=[]
          for(const el of document.querySelectorAll('h2,h3,p,small,strong,label,a,button,.site-stat-values span')) {
            if(!el.textContent.trim() || el.closest('[aria-hidden=true]')) continue
            const style=getComputedStyle(el)
            let bg='rgb(255, 255, 255)'
            for(let parent=el;parent;parent=parent.parentElement){const fill=getComputedStyle(parent).backgroundColor;if(fill!=='rgba(0, 0, 0, 0)'){bg=fill;break}}
            failures.push({selector:el.tagName+'.'+el.className,color:style.color,bg})
          }
          return failures
        })
        for(const pair of errors) assert.ok(contrast(pair.color,pair.bg)>=4.5,`${width}/${theme} ${JSON.stringify(pair)} ratio ${contrast(pair.color,pair.bg)}`)
        for(const selector of ['.site-richText','.site-cta']) {
          const style=await page.locator(selector).evaluate(el=>({bg:getComputedStyle(el).backgroundColor,focus:getComputedStyle(el).getPropertyValue('--focus-on-shell').trim()}))
          assert.equal(style.bg,'rgb(15, 17, 41)','feature band stays dark inside light theme')
          assert.equal(style.focus,'#fbbf24','local focus alias must not inherit light amethyst')
        }
        const bands=await page.locator(offset ? '.site-cards' : '.site-steps').evaluate(el=>getComputedStyle(el).backgroundColor)
        assert.equal(bands,theme==='light'?'rgb(226, 218, 241)':'rgb(15, 17, 41)')
        const cards=await page.locator('.site-card').first().evaluate(el=>{const s=getComputedStyle(el);return {bg:s.backgroundColor,shadow:s.boxShadow,highlight:s.backgroundImage}})
        assert.equal(cards.bg,theme==='light'?'rgb(255, 255, 255)':'rgb(22, 21, 58)')
        assert.notEqual(cards.shadow,'none')
        assert.equal(cards.highlight==='none',theme==='light')
        const topicColors=await page.locator('.article-topics a').evaluateAll(nodes=>nodes.map(el=>getComputedStyle(el).color))
        assert.equal(new Set(topicColors).size,2,'topic links consume cool text colors')
        const series=await page.locator('.site-stat-track span').evaluateAll(nodes=>nodes.map(el=>getComputedStyle(el).backgroundColor))
        assert.equal(new Set(series).size,2,'charts consume cool accents')
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
        assert.equal(await page.locator('html').getAttribute('dir'),'rtl')
        if(process.env.COSMIC_SHOTS){fs.mkdirSync(process.env.COSMIC_SHOTS,{recursive:true});const {bytes}=await captureMaskedScreenshot(page,{fullPage:true});fs.writeFileSync(path.join(process.env.COSMIC_SHOTS,`enrichment-${width}-${theme}-offset${offset}.png`),bytes)}
      } finally {await context.close()}
    }
  } finally {await browser.close()}
})
