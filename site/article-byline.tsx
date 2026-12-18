import Link from 'next/link'

export const articleUpdatedLabel = 'עודכן לאחרונה:'

// Payload's updatedAt is the persisted document update, never the request date.
export function ArticleByline({updatedAt}: {updatedAt: string}) {
  const date = new Date(updatedAt)
  const iso = Number.isNaN(date.getTime()) ? null : date.toISOString()
  return <div className="article-byline">
    <Link href="/#about" rel="author">אהרון כהן</Link>
    {iso && <span>{articleUpdatedLabel} <time dateTime={iso} dir="ltr">{iso.slice(0, 10)}</time></span>}
  </div>
}
