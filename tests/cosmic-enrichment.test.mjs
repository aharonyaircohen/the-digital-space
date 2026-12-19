import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const css=readFileSync(new URL('../app/tokens.css',import.meta.url),'utf8')
const block=selector=>Object.fromEntries([...css.split(selector+'{')[1].split('}')[0].matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([,k,v])=>[k,v]))
const root=block(':root')
const modes={dark:{...root,...block('[data-dark]')},light:{...root,...block('[data-light]')}}
const resolve=(tokens,key)=>tokens[key].replace(/var\((--[\w-]+)\)/g,(_,name)=>resolve(tokens,name))
const lum=hex=>{
  const [r,g,b]=hex.slice(1).match(/../g).map(v=>parseInt(v,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4)
  return r*.2126+g*.7152+b*.0722
}
const contrast=(a,b)=>(Math.max(lum(a),lum(b))+.05)/(Math.min(lum(a),lum(b))+.05)
test('approved cool roles distinguish decoration, surface text and band text',()=>{
  for(const [role,value] of Object.entries({'--teal':'#0d9488','--teal-text':'#0f766e','--sapphire':'#2563eb','--sapphire-bright':'#3b82f6','--amethyst':'#6d28d9','--amethyst-bright':'#7c3aed'})) assert.equal(resolve(modes.light,role),value,role)
  for(const [role,value] of Object.entries({'--teal':'#2dd4bf','--sapphire':'#60a5fa','--night-2':'#16153a'})) assert.equal(resolve(modes.dark,role),value,role)
  for(const [mode,tokens] of Object.entries(modes)) {
    const surfaces=mode==='light'?['--paper','--paper-2']:['--night','--night-2','--section-band']
    for(const surface of surfaces) for(const ink of ['--teal-text','--sapphire-text','--amethyst']) assert.ok(contrast(resolve(tokens,ink),resolve(tokens,surface))>=4.5,`${mode} ${ink} on ${surface}`)
    for(const ink of ['--teal-on-band','--sapphire-on-band']) assert.ok(contrast(resolve(tokens,ink),resolve(tokens,'--section-band'))>=4.5,`${mode} ${ink} on band`)
    for(const end of ['--cta-gradient-start','--cta-gradient-end']) assert.ok(contrast(resolve(tokens,'--on-gold'),resolve(tokens,end))>=4.5,`${mode} CTA ${end}`)
    for(const ink of ['--feature-ink','--feature-muted','--feature-gold','--feature-accent']) assert.ok(contrast(resolve(tokens,ink),resolve(tokens,'--feature-surface'))>=4.5,`${mode} feature ${ink}`)
  }
})
