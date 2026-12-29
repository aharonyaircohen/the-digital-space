import {EmphasisText} from './emphasis.tsx'
import {parseEmphasis} from '../shared/emphasis.ts'

// Keep closing punctuation with the preceding word, including space-separated quotes.
// A nonbreaking inline span survives the shell's emergency overflow-wrap rule.
export function ArticleTitle({title}: {title: string}) {
  const segments = parseEmphasis(title)
  const plain = segments.map(segment => segment.text).join('')
  const ending = /\S+?(?:\s*[\p{Pe}\p{Pf}"'׳״!?.,:;…])+$/u.exec(plain)
  if (!ending) return <EmphasisText text={title}/>
  const start = ending.index
  const end = start + ending[0].length
  return <>{segments.map((segment, index) => {
    const from = segments.slice(0, index).reduce((length, item) => length + item.text.length, 0)
    const to = from + segment.text.length
    const parts = [
      {text: segment.text.slice(0, Math.max(0, Math.min(to, start) - from)), ending: false},
      {text: segment.text.slice(Math.max(0, start - from), Math.max(0, Math.min(to, end) - from)), ending: true},
      {text: segment.text.slice(Math.max(0, Math.max(0, end) - from)), ending: false},
    ].filter(part => part.text.length > 0)
    return parts.map((part, partIndex) => part.ending
      ? <span className="article-title-ending" key={`${index}-${partIndex}`}><span className={segment.emphasis ? 'text-emphasis' : undefined}>{part.text}</span></span>
      : <span className={segment.emphasis ? 'text-emphasis' : undefined} key={`${index}-${partIndex}`}>{part.text}</span>)
  })}</>
}
