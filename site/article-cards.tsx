/* eslint-disable @next/next/no-img-element */
import Link from 'next/link'
import {ArticleTitle} from './article-title'
import {articlePreviewURL} from './article-preview'
import type {ArticleCardData} from './article-card-data'

export type {ArticleCardData} from './article-card-data'
export function ArticleCards({articles}: {articles: ArticleCardData[]}) {
  return <ul className="article-list">{articles.map(a => <li key={a.id}>
    <Link href={'/articles/' + a.sourceId}>
      <div className={'article-preview' + (a.hero ? ' article-preview-upload' : '')}>
        <img src={a.hero?.url || articlePreviewURL(a.topic)} alt=""
          width={a.hero ? a.hero.width : 800} height={a.hero ? a.hero.height : 500} loading="lazy"/>
      </div>
      <h2><ArticleTitle title={a.title}/></h2><span>{a.topic}</span> · <time dateTime={a.publishedAt}>{a.publishedAt.slice(0, 10)}</time>
    </Link>
  </li>)}</ul>
}
