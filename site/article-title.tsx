// Keep closing punctuation with the preceding word, including space-separated quotes.
// A nonbreaking inline span survives the shell's emergency overflow-wrap rule.
export function ArticleTitle({title}: {title: string}) {
  const ending = /\S+?(?:\s*[\p{Pe}\p{Pf}"'׳״!?.,:;…])+$/u.exec(title)
  if (!ending) return title
  return <>{title.slice(0, ending.index)}<span className="article-title-ending">{ending[0]}</span></>
}
