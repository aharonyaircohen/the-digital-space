'use strict'
const {test} = require('node:test')
const assert = require('node:assert/strict')
const {headerFailures, headerPixelFailures} = require('./header-theme.cjs')
const {encodePngForTest} = require('./visual-baseline.cjs')
const rect = {x: 0, y: 0, width: 36, height: 36}
const state = {header:rect, logo:rect, navigation:rect, theme:rect, logoLoaded:true, themeReady:true, avatarRequired:true, avatar:{...rect, radius:'50%', color:'rgb(20, 39, 43)', background:'rgb(217, 182, 111)'}}
test('header rejects missing logo/nav/theme/avatar and invalid avatar shape/contrast', () => {
  assert.deepEqual(headerFailures(state), [])
  for (const role of ['header','logo','navigation','theme','avatar']) assert.ok(headerFailures({...state,[role]:null}).length)
  assert.ok(headerFailures({...state,logoLoaded:false}).length)
  assert.ok(headerFailures({...state,themeReady:false}).length)
  assert.ok(headerFailures({...state,avatar:{...state.avatar,radius:'0px'}}).includes('header-avatar-shape'))
  assert.ok(headerFailures({...state,avatar:{...state.avatar,color:'rgb(0, 0, 0)',background:'rgb(0, 0, 0)'}}).includes('header-avatar-contrast'))
  assert.deepEqual(headerFailures({...state,avatarRequired:false,avatar:null}), [])
})
test('black square privacy regression and blank logo/nav/theme all fail rendered pixel check', () => {
  const png = encodePngForTest({width:36,height:36,colorType:6,colorAt:()=>[0,0,0,255]})
  assert.deepEqual(headerPixelFailures(png,state), ['header-logo-pixels-blank','header-navigation-pixels-blank','header-theme-pixels-blank','header-avatar-pixels-blank'])
  assert.deepEqual(headerPixelFailures(Buffer.from('invalid'),state), ['header-png-invalid'])
})


test('mobile header validates navigation while theme and account are in the closed drawer', () => {
  const mobile = {...state, themeRequired: false, theme: null, accountRequired: false, avatarRequired: false, avatar: null}
  assert.deepEqual(headerFailures(mobile), [])
  assert.ok(headerFailures({...mobile, navigation: null}).includes('header-navigation-missing'))
  assert.ok(headerFailures({...mobile, themeReady: false}).includes('header-theme-unready'))
  const png = encodePngForTest({width:36,height:36,colorType:6,colorAt:(x)=> x % 2 ? [0,0,0,255] : [255,255,255,255]})
  assert.deepEqual(headerPixelFailures(png, mobile), [])
})
