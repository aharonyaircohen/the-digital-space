import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {buildSync} from 'esbuild'
import React from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {systemViewModel, inlineParts} from '../content/manual-system.ts'
import {hasForbiddenSystemCopy} from '../site/manual-copy.ts'
import {SiteSystems} from '../site/collections.ts'
import {demoVideoId, manualDemoPhoto} from '../content/manual-system-media.ts'

const source = path => readFileSync(new URL('../'+path,import.meta.url),'utf8')
const article = JSON.parse(source('content/manual-ro-vortex.json')).markdown
const bundle = buildSync({stdin:{contents:"export {SystemDetail} from './site/system-detail'",resolveDir:process.cwd(),loader:'tsx'},bundle:true,platform:'node',format:'cjs',jsx:'automatic',write:false,external:['react','react/jsx-runtime']}).outputFiles[0].text
const mod={exports:{}}
new Function('require','module','exports',bundle)(createRequire(import.meta.url),mod,mod.exports)
const render = (slug='manual-ro-vortex',text=article) => renderToStaticMarkup(React.createElement(mod.exports.SystemDetail,{article:text,slug,title:''}))

test('canonical source includes complete hydrogen operation, measurements and safety',()=>{
  const model=systemViewModel(article)
  assert.equal(model.kind,'structured')
  assert.deepEqual(model.sections.map(s=>s.heading),['עיקרון המימן','דרישה מוקדמת: מערכת אוסמוזה ביתית','הרכיבים','הוורטקס','המערך כפי שנראה בסרטונים (15.12.2026)','סרטונים','הרכבה','חיבור המימן','מדידות','בטיחות','הערה על המוצרים ב-AliExpress'])
  const connection=model.sections.find(s=>s.heading==='חיבור המימן')
  assert.equal(connection.blocks[0].items.length,5)
  for(const fact of ['ממברנת SPE/PEM','בקבוק אחד חלש מדי ל-5 ליטר','0.5 מיקרון','נדרשים 2.','(USB-C)','-330 mV','-315 mV','-302 mV','-414 mV','ריכוז המימן לא נמדד ישירות','מימן דליק.','אין הצהרה שהם מתאימים למזון','לא מנתקים את הצינור כשיש בו מים']) assert.ok(article.includes(fact),fact)
  assert.doesNotMatch(article,/[\u2013\u2014]|Solo Max Balance|bwt-solo-max-balance|hl=he-IL/)
  const product=inlineParts(model.prerequisite.items[2]).find(p=>p.href)
  assert.equal(product.text,'BWT Solo Max')
  assert.equal(product.href,'https://gordonsystem.co.il/%D7%90%D7%95%D7%A1%D7%9E%D7%95%D7%96%D7%94-%D7%94%D7%A4%D7%95%D7%9B%D7%94/%D7%90%D7%95%D7%A1%D7%9E%D7%95%D7%96%D7%94-%D7%94%D7%A4%D7%95%D7%9B%D7%94-bwt-solo-max-%D7%91%D7%9C%D7%92%D7%99%D7%94')
})
test('demo embeds only approved source videos and the verified full-system photo',()=>{
  const html=render()
  const ids=['Uey2f7YgNug','vUYeawp1gf8','y8I_OCgiWgg']
  assert.equal((html.match(/<iframe /g)||[]).length,3)
  for(const id of ids) assert.match(html,new RegExp(`src="https://www.youtube-nocookie.com/embed/${id}"`))
  assert.equal((html.match(/loading="lazy"/g)||[]).length,3)
  assert.ok(html.includes('סרטוני הדגמה'))
  assert.match(html, /מדידת חיזור \(<bdi dir="ltr">ORP<\/bdi>\),/)
  assert.doesNotMatch(html, /L5xYIPsKDGw|cb5HRGZWSJM|ZKe_Eb0SidI/)
  assert.ok(html.includes(manualDemoPhoto.src))
  assert.ok(html.includes(`alt="${manualDemoPhoto.alt}"`))
  assert.ok(html.includes('width="1024" height="1024"'))
  assert.doesNotMatch(html,/[\u2013\u2014]/)
  for(const slug of ['other-system','manual-ro-vortex-other']) assert.doesNotMatch(render(slug),/<iframe|system-showcase|data-demo-disclaimer/)
  assert.doesNotMatch(render('manual-ro-vortex','# Generic\n\nText'),/<iframe|system-showcase/)
  for(const link of ['https://youtube.com/shorts/unknown','https://youtube.com.evil.test/shorts/Uey2f7YgNug','javascript:alert(1)','https://youtube.com/shorts/Uey2f7YgNug?x=1']) assert.equal(demoVideoId(`[title](${link})`),undefined)
  assert.equal(demoVideoId('[title](https://youtube.com/shorts/Uey2f7YgNug) appended'),undefined)
  const unapproved=article.replace('https://youtube.com/shorts/Uey2f7YgNug','https://example.test/unapproved')
  assert.doesNotMatch(render('manual-ro-vortex',unapproved),/<iframe/)
})

test('legacy guides retain structured rendering; incomplete or reordered hydrogen guides retain every source block',()=>{
  const model=systemViewModel(article)
  const legacyHeadings=['דרישה מוקדמת: מערכת אוסמוזה ביתית','הרכיבים','הרכבה','הערה על המוצרים ב-AliExpress']
  const sectionSource=heading=>article.split('## '+heading+'\n\n')[1].split('\n## ')[0].trim()
  const legacy='# '+model.title+'\n\n'+model.intro+'\n\n'+legacyHeadings.map(h=>'## '+h+'\n\n'+sectionSource(h)).join('\n\n')
  assert.equal(systemViewModel(legacy).kind,'structured')
  for(const changed of [article.replace('## בטיחות','## Unknown safety'),article.replace('## מדידות','## בטיחות'),article.replace('## עיקרון המימן\n\n',''),article+'\n## חיבור המימן\n\nDuplicate']) {
    const fallback=systemViewModel(changed)
    assert.equal(fallback.kind,'generic')
    assert.deepEqual(fallback.blocks.flatMap(b=>b.items),changed.trim().split(/\n+/).map(s=>s.replace(/^#{1,2} |^- |^\d+\. /g,'')))
  }
})


test('approved source copy exception is exact and confined to this system article',()=>{
  const approved={slug:'manual-ro-vortex',article}
  assert.equal(hasForbiddenSystemCopy(approved),false)
  assert.equal(hasForbiddenSystemCopy({article},'manual-ro-vortex'),false)
  for(const changed of [{...approved,slug:'other-system'},{...approved,article:article+'\n'},{...approved,title:'צריך'},
    {...approved,seo:{description:'צריך'}},{article},'צריך', ['צריך']]) assert.equal(hasForbiddenSystemCopy(changed),true)
  const hook=SiteSystems.hooks.beforeValidate[0]
  assert.deepEqual(hook({data:approved}),approved)
  assert.deepEqual(hook({data:{article},originalDoc:{slug:'manual-ro-vortex'}}),{article})
  assert.throws(()=>hook({data:{...approved,article:article+' extra'}}),/restricted expression/)
  assert.throws(()=>hook({data:{...approved,description:'צריך'}}),/restricted expression/)
})

test('visitor hero and video copy are explicit and contain no internal documentation notes',()=>{
  const model=systemViewModel(article)
  for(const text of [model.title,model.intro]) for(const term of ['אוסמוזה הפוכה','כד זכוכית','ורטקס מגנטי','העשרה במימן']) assert.ok(text.includes(term),term)
  const videos=model.sections.find(s=>s.heading==='סרטונים')
  assert.equal(videos.blocks[0].items[0],'שלושה סרטוני הדגמה קצרים (ללא דיבור) שמראים את המערכת בפעולה: מילוי והזרקת מימן, מדידת חיזור (ORP), והמערבולת במערבל המגנטי.')
  for(const text of [article,render()]) assert.doesNotMatch(text,/Building-yama|טלגרם|אין בהם דיבור|התיאור כאן מבוסס|כלא רשומים|לצורך ארכיון|קובצי המקור|נשמרים מקומית|מה חסר בתיעוד|תמונות או צילומי מסך מההרכבה/)
  assert.ok(article.includes('יחידת הסינון של האוסמוזה ההפוכה עצמה לא מופיעה בסרטונים'))
  assert.ok(article.includes('כדי לדעת אותו צריך מד מימן מומס או טיפות טיטרציה למימן'))
})


test('approved component callout appears exactly once immediately before demo components only',()=>{
  const html=render()
  const heading='חשוב לפני שמשנים רכיבים'
  const body='הרכיבים במערכת ההדגמה הזו לא נבחרו במקרה - הם נמדדו והותאמו לעבוד יחד כמכלול מאוזן, מתוך מאמץ לבחור בכל פרמטר את הרכיב האיכותי והמתאים ביותר. החלפה של רכיב בודד (כמו משאבה, ממברנה, וסת או מחבר) עלולה להפר את האיזון הזה ולפגוע בזרימה, בלחץ, בנוחות בעבודה או בתוצאה הסופית.'
  const callout=html.match(/<aside class="system-prerequisite system-component-callout"[^>]*>(.*?)<\/aside>/s)
  assert.ok(callout,'semantic callout exists')
  assert.equal((html.match(/data-component-callout/g)||[]).length,1)
  assert.ok(callout[0].includes('aria-labelledby="component-callout-heading"'))
  assert.ok(callout[1].includes(`<h2 id="component-callout-heading">${heading}</h2><p>${body}</p>`))
  assert.doesNotMatch(callout[0],/[\u2010-\u2015\u2212]/u)
  assert.ok(html.includes(`${callout[0]}<h2>הרכיבים</h2><ol class="system-grid">`))
  for(const slug of ['other-system','manual-ro-vortex-other']) assert.doesNotMatch(render(slug),/data-component-callout|חשוב לפני שמשנים רכיבים/)
  assert.doesNotMatch(render('manual-ro-vortex','# Generic\n\nText'),/data-component-callout|חשוב לפני שמשנים רכיבים/)
})
