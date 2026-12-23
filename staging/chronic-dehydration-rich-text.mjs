// Shared Lexical builder for the approved chronic-dehydration copy.
// The original sample only used headings, bold, rules and escaped hyphens; the
// full course also uses italics, lists and blockquotes. One parser serves both:
// `extended` enables the additional approved syntax and dash normalization.
const textNode = (text, format = 0) => ({type: 'text', version: 1, detail: 0, format, mode: 'normal', style: '', text})
const block = (type, children, extra = {}) => ({type, version: 1, direction: 'rtl', indent: 0, format: '', children, ...extra})
const ESCAPABLE = /[\\`*_{}\[\]()#+\-.!>:=]/u
const DASHES = /[\u2013\u2014]/gu

// Chief/Aharon approved copy is preserved verbatim except em/en dashes.
// Hebrew maqaf (U+05BE) is not an em/en dash and is intentionally untouched.
export const normalizeDashes = text => text.replace(DASHES, '-')

// Text formats are Lexical's bitmask: bold=1, italic=2, bold+italic=3.
// Asterisk runs toggle emphasis, which also covers nested `**bold *italic***`.
function inlineNodes(line, extended) {
  const nodes = []
  let text = ''
  let format = 0
  const push = () => { if (text) { nodes.push(textNode(text, format)); text = '' } }
  for (let index = 0; index < line.length;) {
    const char = line[index]
    if (char === '\\' && index + 1 < line.length && ESCAPABLE.test(line[index + 1])) {
      text += line[index + 1]
      index += 2
      continue
    }
    if (extended && char === '[') {
      const link = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/u.exec(line.slice(index))
      if (link) {
        push()
        const url = new URL(link[2])
        if (!['https:', 'http:'].includes(url.protocol)) throw new Error('UNSAFE_LINK')
        const children = inlineNodes(link[1], true).map(node => ({...node, format: node.format | format}))
        nodes.push(block('link', children, {version: 2, fields: {
          linkType: 'custom', url: url.href, newTab: true,
        }}))
        index += link[0].length
        continue
      }
    }
    if (char === '*') {
      let run = 0
      while (line[index + run] === '*') run++
      // Legacy mode stays strict; extended mode accepts 1-3 marker runs only.
      if (run > 3 || (!extended && run !== 2)) throw new Error('UNSUPPORTED_MARKUP')
      push()
      format ^= run === 1 ? 2 : run === 2 ? 1 : 3
      index += run
      continue
    }
    // An unescaped heading marker or code fence is never valid inline prose.
    if (char === '#' || char === '`') throw new Error('UNSUPPORTED_MARKUP')
    text += char
    index++
  }
  if (format !== 0) throw new Error('UNBALANCED_MARKUP')
  push()
  return nodes
}

export function richLessonBody(markdown, {extended = false} = {}) {
  const children = []
  let lines = []
  let quote = []
  const lists = []
  const inline = line => inlineNodes(line, extended)
  const flushParagraph = () => {
    if (lines.length) children.push(block('paragraph', lines.flatMap((line, index) => [
      ...(index ? [{type: 'linebreak', version: 1}] : []), ...inline(line),
    ])))
    lines = []
  }
  const flushQuote = () => {
    if (quote.length) children.push(block('quote', quote.flatMap((line, index) => [
      ...(index ? [{type: 'linebreak', version: 1}] : []), ...inline(line),
    ])))
    quote = []
  }
  const flushAll = () => { flushParagraph(); flushQuote(); lists.length = 0 }
  for (const raw of markdown.split('\n')) {
    const line = extended ? normalizeDashes(raw) : raw
    const heading = /^(#{1,6}) (.+)$/u.exec(line)
    const item = extended && /^(\s*)(?:([*+-])|(\d+)\.)\s+(.+)$/u.exec(line)
    const quoted = extended && /^>\s?(.*)$/u.exec(line)
    if (heading) {
      flushAll()
      if (heading[2] === '---') children.push({type: 'horizontalrule', version: 1})
      else children.push(block('heading', inline(heading[2]), {tag: `h${heading[1].length}`}))
    } else if (line === '---') {
      flushAll()
      children.push({type: 'horizontalrule', version: 1})
    } else if (!line.trim()) {
      // Blank lines separate prose but do not flatten Markdown list hierarchy.
      flushParagraph(); flushQuote()
    } else if (item) {
      flushParagraph(); flushQuote()
      const indentation = item[1].replaceAll('\t', '    ').length
      const listType = item[3] ? 'number' : 'bullet'
      while (lists.length && lists.at(-1).indentation > indentation) lists.pop()
      if (lists.length && lists.at(-1).indentation === indentation && lists.at(-1).node.listType !== listType) lists.pop()
      if (!lists.length || lists.at(-1).indentation < indentation) {
        const node = block('list', [], {listType, start: item[3] ? Number(item[3]) : 1, tag: item[3] ? 'ol' : 'ul'})
        const parent = lists.at(-1)?.node.children.at(-1)
        if (parent) parent.children.push(node)
        else children.push(node)
        lists.push({node, indentation})
      }
      const list = lists.at(-1).node
      list.children.push(block('listitem', inline(item[4]), {value: item[3] ? Number(item[3]) : list.children.length + 1}))
    } else if (quoted) {
      flushParagraph(); lists.length = 0
      quote.push(quoted[1])
    } else if (lists.length && /^\s+/u.test(line)) {
      // Indented continuation prose belongs to the preceding list item.
      lists.at(-1).node.children.at(-1).children.push({type: 'linebreak', version: 1}, ...inline(line.trimStart()))
    } else {
      lists.length = 0; flushQuote()
      lines.push(line)
    }
  }
  flushAll()
  return {root: block('root', children)}
}

export const normalizeText = text => text.replace(/\s+/gu, ' ').trim()

// Canonical prose: markdown markers are syntax, not approved copy. Every other
// character (including maqaf, escapes' literal value and whitespace meaning)
// survives; em/en dashes are normalized exactly as in the fixtures.
export function cleanSourceText(markdown) {
  return normalizeText(normalizeDashes(markdown)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/gu, '$1')
    .replace(/^#{1,6} /gmu, '')
    .replace(/^\s*(?:[*+-]|\d+\.)\s+/gmu, '')
    .replace(/^>\s?/gmu, '')
    .replace(/^---$/gmu, '')
    .replace(/\*\*\*|\*\*|\*/gu, '')
    .replace(/\\([\\`*_{}\[\]()#+\-.!>:=])/gu, '$1'))
}

export function richBodyText(body) {
  // Only block containers add a line break; inline children stay adjacent.
  const separator = node => ['root', 'list'].includes(node.type) ? '\n' : ''
  const read = node => node.type === 'text' ? node.text : node.type === 'linebreak' ? '\n' :
    (node.children ?? []).map(child => child.type === 'list' ? `\n${read(child)}\n` : read(child)).join(separator(node))
  return normalizeText(read(body.root))
}
