import patches from './chronic-dehydration-76-patches.json' with {type: 'json'}
import {legacyClose, legacyOpen} from '../shared/emphasis.ts'

// Exact approved text pairs extracted from tasks76's verified content plan.
const oldURL = 'https://digitalcommons.wku.edu/ijes/vol15/iss4/4/'
export const correctedStudyURL = 'https://digitalcommons.wku.edu/ijesab/vol11/iss4/31/'
export const correctedStudyLabel = 'מחקר: צריכת מים גבוהה יותר קשורה לסיכון נמוך יותר לעמידות לאינסולין'
const continuation = 'להמשך הדרך יש קורס המשך: שיטת רוויה תאית.'
type Node = {type?: string; text?: string; children?: Node[]; fields?: {url?: string}; [key: string]: unknown}

const prefix = 'התייבשות תוך־תאית ו'
const emphasized = 'בצורת תאית'
const prefixedPlain = 'שיעור 6: ' + prefix
const legacyOpenPrefix = 'שיעור 6: ' + prefix + legacyOpen + emphasized + legacyClose
const legacyReleased = prefix + legacyOpen + emphasized + legacyClose
const migratedSingle = prefix + emphasized

function findParent(root: Node | undefined, target: Node): Node | undefined {
  if (!root) return undefined
  for (const child of root.children ?? []) {
    if (child === target) return root
    const found = findParent(child, target)
    if (found) return found
  }
  return undefined
}

// Position 6's legacy from-string contained the old guillemet pair. Accept both
// pre-release and already-migrated bodies and normalize to the bold text nodes
// rendered through .text-emphasis, without corrupting legacy match semantics.
function canonizeLessonSixHeading(result: {root?: Node}, nodes: Node[]) {
  const matches = nodes.filter(node => node.type === 'text' &&
    [legacyOpenPrefix, legacyReleased, migratedSingle, prefix, prefixedPlain].includes(node.text ?? ''))
  if (matches.length !== 1) throw new Error('TASKS76_CONTENT_DRIFT')
  const node = matches[0]
  const parent = findParent(result.root, node)
  if (!parent?.children) throw new Error('TASKS76_BODY_INVALID')
  const baseFormat = Number(node.format ?? 0)
  if (node.text === prefix || node.text === prefixedPlain) {
    const index = parent.children.indexOf(node)
    const next = parent.children[index + 1]
    if (next?.type === 'text' && next.text === emphasized && (Number(next.format ?? 0) & 1)) {
      node.text = prefix
      return
    }
    throw new Error('TASKS76_CONTENT_DRIFT')
  }
  parent.children = parent.children.flatMap(child => child === node ? [
    {...node, text: prefix, format: baseFormat},
    {...node, text: emphasized, format: baseFormat | 1},
  ] : [child])
}

export function releaseLessonBody(body: unknown, position: number): unknown {
  const result = structuredClone(body) as {root?: Node}
  if (!result?.root || !Array.isArray(result.root.children)) throw new Error('TASKS76_BODY_INVALID')
  const nodes: Node[] = []
  function visit(node: Node) {nodes.push(node); node.children?.forEach(visit)}
  visit(result.root)
  if (position === 6) {
    canonizeLessonSixHeading(result, nodes)
    return result
  }
  for (const pair of (patches as Record<string, {from: string; to: string}[]>)[position] ?? []) {
    // The year change is scoped to the verified study paragraph, never other 2022 mentions.
    const candidates = position === 7 && pair.from !== patches['7'][0].from ? nodes.filter(n => n.type === 'paragraph' && n.children?.some(c =>
      c.text === '💧 מחקר נוסף, שפורסם בשנת ' || c.text === '💧 מחקר נוסף, שהוצג ב-')).flatMap(n => n.children ?? []) : nodes
    const matches = candidates.filter(n => n.type === 'text' && n.text === pair.from)
    if (matches.length === 1) matches[0].text = pair.to
    else if (matches.length !== 0 || !candidates.some(n => n.type === 'text' && n.text === pair.to)) throw new Error('TASKS76_CONTENT_DRIFT')
  }
  if (position === 7) {
    const links = nodes.filter(n => ['link', 'autolink'].includes(n.type ?? '') && [oldURL, correctedStudyURL].includes(n.fields?.url ?? ''))
    if (links.length !== 1 || links[0].children?.length !== 1 || links[0].children[0].type !== 'text') throw new Error('TASKS76_STUDY_LINK_DRIFT')
    links[0].fields!.url = correctedStudyURL
    links[0].children![0].text = correctedStudyLabel
  }
  if (position === 9) {
    // Remove only the supplied standalone continuation paragraph, preserving adjacent content.
    result.root.children = result.root.children.filter(n => !(n.type === 'paragraph' && n.children?.length === 1 && n.children[0].text === continuation))
    if (JSON.stringify(result).includes(continuation)) throw new Error('TASKS76_CONTINUATION_DRIFT')
  }
  return result
}
