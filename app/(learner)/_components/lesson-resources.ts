import {resolveLessonLink, resourceTitle, type LessonDestination} from './lesson-link-policy.ts'

export type ResourceNode = {
  type: string; text?: string; children?: ResourceNode[]
  fields?: {url?: unknown; linkType?: string}
}
export type LessonResource = LessonDestination & {title: string}
export type ResourceSegment = {kind: 'prose'; children: ResourceNode[]} | {kind: 'resources'; resources: LessonResource[]}
export const nodeText = (node: ResourceNode): string => node.text ?? (node.children ?? []).map(nodeText).join('')

/** Partition logical lines without touching stored content or moving surrounding prose. */
export function segmentLessonParagraph(children: readonly ResourceNode[], labels?: Readonly<Record<string, string>>): ResourceSegment[] {
  const lines: ResourceNode[][] = [[]]
  for (const child of children) {
    if (child.type === 'linebreak') lines.push([])
    else lines[lines.length - 1].push(child)
  }
  const segments: ResourceSegment[] = []
  for (const line of lines) {
    const meaningful = line.filter(node => !(node.type === 'text' && !nodeText(node).trim()))
    const link = meaningful.length === 1 && ['link', 'autolink'].includes(meaningful[0].type) ? meaningful[0] : null
    const destination = link && link.fields?.linkType !== 'internal' ? resolveLessonLink(link.fields?.url) : null
    const previous = segments.at(-1)
    if (link && destination?.external) {
      const resource = {...destination, title: labels?.[destination.href] ?? resourceTitle(nodeText(link), destination)}
      if (previous?.kind === 'resources') previous.resources.push(resource)
      else segments.push({kind: 'resources', resources: [resource]})
    } else if (previous?.kind === 'prose') {
      previous.children.push({type: 'linebreak'}, ...line)
    } else segments.push({kind: 'prose', children: [...line]})
  }
  return segments
}

/** Root-level only: lists, media and unknown structures retain the standard converter path. */
export function prepareLessonResources<T extends {root: {children: ResourceNode[]}}>(body: T, labels?: Readonly<Record<string, string>>): T {
  const children: ResourceNode[] = []
  for (const node of body.root.children) {
    if (node.type !== 'paragraph' || !node.children) {children.push(node); continue}
    const segments = segmentLessonParagraph(node.children, labels)
    if (!segments.some(segment => segment.kind === 'resources')) {children.push(node); continue}
    for (const segment of segments) {
      if (segment.kind === 'prose') {
        if (segment.children.some(child => nodeText(child).trim() || child.type !== 'text')) children.push({...node, children: segment.children})
      } else {
        const last = children.at(-1) as (ResourceNode & {resources?: LessonResource[]}) | undefined
        if (last?.type === 'lesson-resources' && Array.isArray(last.resources)) {
          children[children.length - 1] = {...last, resources: [...last.resources, ...segment.resources]} as ResourceNode
        }
        else children.push({type: 'lesson-resources', version: 1, resources: segment.resources} as ResourceNode)
      }
    }
  }
  return {...body, root: {...body.root, children}}
}
