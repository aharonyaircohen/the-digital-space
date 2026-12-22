import test from 'node:test'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {transformSync} from 'esbuild'
import assert from 'node:assert/strict'
import {isExternalLink, publicLinkProps} from '../site/link-policy.ts'
import {inspectLinks, auditRepository} from '../scripts/external-link-guard.mjs'
import {articleHTML} from '../site/articles.ts'
import {Window} from 'happy-dom'
const origin = 'https://preview.example.invalid'

test('one URL policy covers canonical/configured origins, relative and non-network links', () => {
  for (const href of [undefined, null, 3, '', '/', '/about', '../about', 'about', '?q=x', '#details', 'mailto:hi@example.invalid', 'tel:+10000000000', 'https://GAMEOFCREATION.tech:443/a', 'http://gameofcreation.tech:80/a', '//gameofcreation.tech/a', origin + '/a', 'javascript:alert(1)', 'https://[bad']) {
    assert.equal(isExternalLink(href, origin), false, String(href))
    assert.equal(publicLinkProps(href, 'author opener', origin).target, undefined)
  }
  for (const href of ['https://example.invalid/a', 'http://example.invalid/a', '//example.invalid/a', '/\\example.invalid/a', 'https://gameofcreation.tech.evil.invalid/', 'https://gameofcreation.tech@evil.invalid/', 'https://www.gameofcreation.tech/', 'https://gameofcreation.tech:444/', 'https://gameofcreation.tech./', 'https://preview.example.invalid:444/', 'https://wa.me/123', 'https://youtube.com/watch?v=x']) {
    assert.equal(isExternalLink(href, origin), true, href)
    assert.deepEqual(publicLinkProps(href, 'author nofollow opener OPENER', origin), {target: '_blank', rel: 'author nofollow noopener noreferrer'})
  }
})
test('rel security tokens are normalized without losing unrelated tokens', () => {
  assert.deepEqual(publicLinkProps('https://outside.invalid', 'NOOPENER NoReFeRrEr nofollow OPENER'), {target:'_blank', rel:'noopener noreferrer nofollow'})
})
test('article policy runs after attachment rewriting, retaining sanitation and harmless rel tokens', () => {
  const w = new Window()
  try {
    w.document.body.innerHTML = articleHTML('<a href="https://outside.invalid" target="named" rel="opener nofollow">external</a><a href="/inside" target="_blank">internal</a><a href="tel:+123">phone</a><a href="mailto:a@example.invalid">mail</a><a href="https://gameofcreation.tech/a" target="_blank">canonical</a><a href="./mapped">mapped</a><a href="javascript:alert(1)" onclick="bad()">unsafe</a><a href="//outside.invalid">network</a><img src="./image"><a href="https://old.invalid">local</a>', {'./mapped': 'https://vendor.invalid', './image': '/image.png', 'https://old.invalid': '/attachment.pdf'})
    const links = [...w.document.querySelectorAll('a')]
    for (const i of [0,5]) {assert.equal(links[i].target,'_blank'); assert.ok(links[i].relList.contains('noopener')); assert.ok(links[i].relList.contains('noreferrer'))}
    assert.equal(links[0].rel, 'nofollow noopener noreferrer')
    for (const i of [1,2,3,4,8]) assert.equal(links[i].target,'')
    assert.equal(links[2].getAttribute('href'),'tel:+123')
    assert.equal(links[6].hasAttribute('href'),false)
    assert.equal(links[6].hasAttribute('onclick'),false)
    assert.equal(links[7].hasAttribute('href'),false)
    assert.equal(w.document.querySelector('img').getAttribute('src'),'/image.png')
  } finally {w.happyDOM.abort()}
})
test('repository AST guard covers all source directories and current renderer inventory', () => assert.deepEqual(auditRepository(), []))
test('AST mutation probes catch raw, Next alias, MUI and dynamic/spread bypasses', () => {
  const unsafe = [
    '<a href="https://outside.invalid">x</a>',
    '<a href={dynamic}>x</a>',
    'import Route from "next/link"; const x=<Route href={dynamic}>x</Route>',
    'import {Button as Action} from "@mui/material"; const x=<Action href={dynamic}>x</Action>',
    'import Route from "next/link"; import Box from "@mui/material/Box"; const x=<Box component={Route} {...props}/> ',
    '<a {...props}/> ',
    'import {Button as Action} from "@mui/material"; const x=<Action {...props}/>',
    'import * as MUI from "@mui/material"; const x=<MUI.Link {...props}/>',
    'import {publicLinkProps} from "../site/link-policy"; const x=<a href={href} {...publicLinkProps(href)} {...props}/>',
    'import {publicLinkProps} from "../site/link-policy"; const x=<a href={href} {...publicLinkProps(href)} target="_self"/>',
    'import {publicLinkProps} from "../site/link-policy"; const x=<a href={href} {...publicLinkProps(other)}/>',
    '<div dangerouslySetInnerHTML={{__html: source}}/>',
    '<a href="/inside" target="_blank"/>',
    '<a href="/inside" target={dynamicTarget}/>',
    '<a href="https://outside.invalid" target="_blank" rel="OPENER noopener noreferrer"/>',
    '<a href="https://gameofcreation.tech/path" target="_blank" rel="noopener noreferrer"/>',
    'const html = `<a href="${dynamic}">x</a>`',
    'const html = `<a href="/inside" target="_blank">x</a>`',
    'const html = `<a href="https&colon;//outside.invalid">x</a>`',
    'const html = `<a data-href="/inside" href=https://outside.invalid>x</a>`',
    'const html = `<a href="/inside" target=_blank>x</a>`',
    'const html = `<a href=/inside target=&#95;blank>x</a>`',
    'const html = `<a HREF=https://outside.invalid>x</a>`',
    'const html = `<a href=https://outside.invalid target=_blank rel="opener noopener noreferrer">x</a>`',
    'const html = `<a href="https://outside.invalid" target="_blank" rel="no&#111;pener noreferrer opener">x</a>`',

    'const html = `<a href="https://outside.invalid" target="_blank" rel="opener noopener noreferrer">x</a>`',
    'const html = `<a href="https://gameofcreation.tech/path" target="_blank" rel="noopener noreferrer">x</a>`',
    'import Link from "next/link"; const Route=Link; const x=<Route {...props}/>',
    'import Link from "next/link"; const First=Link; const Route=First; const x=<Route {...props}/>',
    'import * as MUI from "@mui/material"; const Route=MUI.Link; const x=<Route {...props}/>',
    'const x=<DynamicLink {...props}/>',

  ]
  for (const source of unsafe) assert.ok(inspectLinks(source).length, source)
  for (const source of ['<a href="/about"/>', 'import {publicLinkProps as policy} from "../site/link-policy"; const x=<a href={href} {...policy(href)}/>','<a href="https://outside.invalid" target="_blank" rel="nofollow noopener noreferrer"/>']) assert.deepEqual(inspectLinks(source),[],source)
})

test('HTML string guard permits same-tab canonical and local links and secured external links', () => {
  for (const source of [
    'const html = `<a href="/inside">x</a>`',
    'const html = `<a href=/inside target=_self>x</a>`',
    'const html = `<a data-href="https://outside.invalid" href=/inside>x</a>`',
    'const html = `<a href=https://outside.invalid target=_blank rel="noopener noreferrer">x</a>`',
    'const html = `<a href="https&colon;//outside.invalid" target="_blank" rel="noopener noreferrer">x</a>`',

    'const html = `<a href="https://gameofcreation.tech/path">x</a>`',
    'const html = `<a href="tel:+123" target="_self">x</a>`',
    'const html = `<a href="https://outside.invalid" target="_blank" rel="nofollow noopener noreferrer">x</a>`',
  ]) assert.deepEqual(inspectLinks(source), [], source)
})

test('standalone browser policy has no Node-global requirement while Next origin injection survives', () => {
  const source = readFileSync(new URL('../site/link-policy.ts', import.meta.url), 'utf8')
  for (const [define, expected] of [[{}, 'https://gameofcreation.tech'], [{'process.env.NEXT_PUBLIC_LINK_ORIGIN': JSON.stringify(origin)}, origin]]) {
    const {code} = transformSync(source, {loader:'ts', format:'cjs', define})
    const context = {module:{exports:{}}}
    runInNewContext(code, context)
    assert.equal(context.module.exports.publicLinkOrigin(), expected)
  }
})
