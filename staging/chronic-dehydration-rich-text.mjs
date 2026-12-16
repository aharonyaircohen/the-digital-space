// The approved lesson uses only headings, bold, rules and escaped hyphens.
// Reject unsupported syntax instead of silently losing source punctuation.
const textNode = (text, format = 0) => ({type: 'text', version: 1, detail: 0, format, mode: 'normal', style: '', text})
const block = (type, children, extra = {}) => ({type, version: 1, direction: 'rtl', indent: 0, format: '', children, ...extra})
function inline(text) {
  const parts = text.replaceAll('\\-', '-').split('**')
  if (parts.length % 2 !== 1 || parts.some(part => /[*#\\]/u.test(part))) throw new Error('UNSUPPORTED_MARKUP')
  return parts.flatMap((part, index) => part ? [textNode(part, index % 2)] : [])
}
export function richLessonBody(markdown) {
  const children = []
  let lines = []
  const flush = () => {
    if (lines.length) children.push(block('paragraph', lines.flatMap((line, index) => [
      ...(index ? [{type: 'linebreak', version: 1}] : []), ...inline(line),
    ])))
    lines = []
  }
  for (const line of markdown.split('\n')) {
    const heading = /^(#{2,3}) (.+)$/u.exec(line)
    if (!line.trim() || heading || line === '---') {
      flush()
      if (heading) children.push(block('heading', inline(heading[2]), {tag: `h${heading[1].length}`}))
      if (line === '---') children.push({type: 'horizontalrule', version: 1})
    } else lines.push(line)
  }
  flush()
  return {root: block('root', children)}
}
export const normalizeText = text => text.replace(/\s+/gu, ' ').trim()
export function cleanSourceText(markdown) {
  return normalizeText(markdown.replace(/^#{2,3} /gmu, '').replace(/^---$/gmu, '').replaceAll('**', '').replaceAll('\\-', '-'))
}
export function richBodyText(body) {
  const read = node => node.type === 'text' ? node.text : node.type === 'linebreak' ? '\n' :
    (node.children ?? []).map(read).join(node.type === 'root' ? '\n' : '')
  return normalizeText(read(body.root))
}
