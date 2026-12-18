/* eslint-disable @next/next/no-img-element */
import Link from 'next/link'
import type {SiteArticle} from '../payload-types'
import {ArticleTitle} from './article-title'
import {articlePreviewURL} from './article-preview'

// A client-safe preview contract keeps article bodies and CMS internals off the list boundary.
export type ArticleCardData = Pick<SiteArticle, 'id' | 'sourceId' | 'title' | 'topic' | 'publishedAt'>
export function ArticleCards({articles}: {articles: ArticleCardData[]}) {
  return <ul className="article-list">{articles.map(a => <li key={a.id}>
    <Link href={'/articles/' + a.sourceId}>
      <div className="article-preview"><img src={articlePreviewURL(a.topic)} alt="" width="800" height="500" loading="lazy"/></div>
      <h2><ArticleTitle title={a.title}/></h2><span>{a.topic}</span> · <time dateTime={a.publishedAt}>{a.publishedAt.slice(0, 10)}</time>
    </Link>
  </li>)}</ul>
}
