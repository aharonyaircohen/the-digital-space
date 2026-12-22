import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {createRequire} from 'node:module'
import {renderToStaticMarkup} from 'react-dom/server'
import {createElement} from 'react'
const require=createRequire(import.meta.url)
const root=process.cwd()
const build=await require('esbuild').build({entryPoints:['app/(learner)/_components/mobile-lesson-navigation.tsx'],bundle:true,write:false,platform:'node',format:'cjs',external:['react','react-dom','react/jsx-runtime'],jsx:'automatic'})
const Module=require('node:module')
const fixture=new Module(path.join(root,'mobile-lessons-unit.cjs'))
fixture.filename=path.join(root,'mobile-lessons-unit.cjs')
fixture.paths=Module._nodeModulePaths(root)
fixture._compile(build.outputFiles[0].text,fixture.filename)
const {MobileLessonNavigation}=fixture.exports

test('mobile lesson navigation exposes existing label, position and modal state',()=>{
  for(const open of [false,true]){
    const html=renderToStaticMarkup(createElement(MobileLessonNavigation,{open,ready:true,position:2,total:10,onOpen(){},triggerRef:null}))
    assert.match(html,/שיעורים/);assert.match(html,/שיעור 2 מתוך 10/)
    assert.match(html,new RegExp(`aria-expanded="${open}"`));assert.match(html,/aria-haspopup="dialog"/)
    assert.match(html,/aria-hidden="true"/);assert.doesNotMatch(html,/<button[^>]*disabled/)
  }
})
test('hydration disables trigger; row precedes continue and player and has no selection responsibilities',()=>{
  const html=renderToStaticMarkup(createElement(MobileLessonNavigation,{open:false,ready:false,position:2,total:10,onOpen(){},triggerRef:null}))
  assert.match(html,/<button[^>]*disabled/)
  const source=fs.readFileSync('app/(learner)/_components/video-course.tsx','utf8')
  assert.match(source,/xs: '"navigation" "continue" "player"'/)
  assert.match(source,/xs: '"navigation" "player"'/)
  assert.ok(source.indexOf('<MobileLessonNavigation')<source.indexOf('ref={playerHeading}'))
})
