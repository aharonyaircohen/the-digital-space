import {emphasisHtml} from '../shared/emphasis.ts'
import {readFileSync} from 'node:fs'
import {journeySeedCopy} from '../site/journey.ts'

// Existing source contracts now inspect the fixed template with seeded CMS text.
// The separate renderer regression compares actual HTML with the frozen source.
export function journeySource() {
  const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
  const template = read('../app/(landing)/courses/masa-banishima/body.tsx')
  const summary = template.match(/const registrationSummary = (.+)\n/)?.[1]
  // Existing content contracts inspect the expanded shared JSX. Runtime tests
  // separately require both exact descriptions and their aria-describedby links.
  const body = template
    .replaceAll('{shortLanding ? bindMasaCancellationPolicy(approvedShortCopy.faqDatesAnswer) : registrationSummary}', '{registrationSummary}')
    .replace(/<EmphasisText text=\{copy\.(\w+)\}\s*\/>/g, (_, key) => emphasisHtml(journeySeedCopy[key], '', 'text-emphasis').replaceAll('class=','className='))
    .replaceAll('{registrationSummary}', summary ? '{' + summary + '}' : '{registrationSummary}')
    .replaceAll(/ aria-describedby="(?:hero|details)-registration-note"/g, '')
    .replace(/(aria-label|alt)=\{copy\.(\w+)\}/g, (_, attr, key) => attr+'='+JSON.stringify(journeySeedCopy[key]))
    .replace(/\{copy\.priceLabel\}/g, '{landingPriceLabel}')
    .replace(/\{copy\.(\w+)\}/g, (_, key) => journeySeedCopy[key])
  return read('../app/(landing)/courses/masa-banishima/page.tsx')+'\n'+body
}
