import Link from 'next/link'
import type {SiteArticle} from '../payload-types'
import {articleCardData} from './article-card-data'
import {ArticleCards} from './article-pages'
import {loadRelatedArticles} from './article-related'
import {sitePayload} from './data'
import './article-continuation.css'

// Rendered once, immediately after ArticleBody, by the article route. The
// labeled section stays empty of new headings when there is nothing to show.
export async function ArticleContinuation({article}: {article: SiteArticle}) {
  const related = await loadRelatedArticles(await sitePayload(), article)
  return <section className="article-continuation" aria-label="מאמרים נוספים">
    <nav className="article-topics" aria-label="חזרה לנושא">
      <Link href={'/articles?topic=' + encodeURIComponent(article.topic)}>חזרה לנושא</Link>
    </nav>
    {related.length > 0 && <div className="article-continuation-related">
      <p className="article-continuation-label">מאמרים נוספים</p>
      <ArticleCards articles={related.map(articleCardData)}/>
    </div>}
  </section>
}
