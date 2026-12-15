import {readFileSync} from 'node:fs'
import {journeySeedCopy} from '../site/journey.ts'

// Existing source contracts now inspect the fixed template with seeded CMS text.
// The separate renderer regression compares actual HTML with the frozen source.
export function journeySource() {
  const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
  const body = read('../app/(landing)/courses/masa-banishima/body.tsx')
    .replace(/(aria-label|alt)=\{copy\.(\w+)\}/g, (_, attr, key) => attr+'='+JSON.stringify(journeySeedCopy[key]))
    .replace(/\{copy\.priceLabel\}/g, '{landingPriceLabel}')
    .replace(/\{copy\.(\w+)\}/g, (_, key) => journeySeedCopy[key])
  return read('../app/(landing)/courses/masa-banishima/page.tsx')+'\n'+body
}
