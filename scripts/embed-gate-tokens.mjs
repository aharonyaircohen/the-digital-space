import {readFileSync, writeFileSync} from 'node:fs'
import {compile, serialize, stringify} from 'stylis'

// Reuse the canonical token parser; omit all font-face rules so the boundary has
// no asset dependencies. Theme selection uses the browser preference before auth.
export function embeddedGateTokens(css) {
  const rules = compile(css).filter(node => node.type === 'rule' && [':root', '[data-light]'].includes(node.props.join(',')))
  if (rules.length !== 2) throw Error('Expected canonical root and light token rules')
  const root = serialize(rules.filter(node => node.props[0] === ':root'), stringify)
  const light = serialize(rules.filter(node => node.props[0] === '[data-light]'), stringify).replace('[data-light]', ':root')
  const value = root + '@media(prefers-color-scheme:light){' + light + '}'
  if (/<\/style|url\(|@import/i.test(value)) throw Error('Unsafe gate token embed')
  return '// Generated from app/tokens.css by scripts/embed-gate-tokens.mjs. Do not edit.\nexport const gateTokens = ' + JSON.stringify(value) + '\n'
}
const result = embeddedGateTokens(readFileSync(new URL('../app/tokens.css', import.meta.url), 'utf8'))
const target = new URL('../staging/gate/tokens.generated.ts', import.meta.url)
if (process.argv.includes('--check')) {
  if (readFileSync(target, 'utf8') !== result) throw Error('Stale staging gate tokens')
} else writeFileSync(target, result)
