import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { compile, serialize, stringify } from 'stylis'

// A build artifact, never a second palette owner. Only fonts and the default
// root are embedded: the standalone consumer retains its original theme cascade.
export function embeddedEmailTokens(css) {
  const nodes = compile(css).filter(node => node.type === '@font-face' ||
    (node.type === 'rule' && node.props.length === 1 && node.props[0] === ':root'))
  if (nodes.filter(node => node.type === 'rule').length !== 1) throw Error('Expected one token root')
  const embedded = serialize(nodes, stringify)
  if (/<\/style|@import/i.test(embedded)) throw Error('Unsafe embedded CSS')
  return '// Generated from app/tokens.css by npm run tokens:embed. Do not edit.\n' +
    `export const emailPageTokens = ${JSON.stringify(embedded)}\n`
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = embeddedEmailTokens(readFileSync(new URL('../app/tokens.css', import.meta.url), 'utf8'))
  const target = new URL('../app/email-page-tokens.generated.ts', import.meta.url)
  if (process.argv.includes('--check')) {
    if (readFileSync(target, 'utf8') !== result) throw Error('Stale embedded tokens; run npm run tokens:embed')
  } else writeFileSync(target, result)
}
