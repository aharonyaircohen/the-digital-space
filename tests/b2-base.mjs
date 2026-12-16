import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'

// Frozen actual sources from 8738c107, not reconstructed expectations.
export async function baseModule(name, originalPath) {
  const source = readFileSync(new URL(`./fixtures/b2/${name}.ts.txt`, import.meta.url), 'utf8')
    .replace(/from '([^']+)'/g, (_, specifier) => `from '${new URL(specifier, new URL('../' + originalPath, import.meta.url)).href}'`)
  return import('data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(source)).toString('base64'))
}
