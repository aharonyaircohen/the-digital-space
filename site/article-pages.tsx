import Link from 'next/link'
import {ArticleByline} from './article-byline'
import {ArticleTitle} from './article-title'
import {ArticleSearch} from './article-search'
import type {SearchParams} from './article-search-state'
/* eslint-disable @next/next/no-img-element */
import type {ReactNode} from 'react'
import type {SiteArticle} from '../payload-types'
import {sitePayload} from './data'
import {articleHTML, articleTopics, readArticles, resolveArticleAssets, validArticleSourceId} from './articles'
import {notFound} from 'next/navigation'
import './site.css'
import './articles.css'

export function heroURL(article: SiteArticle) {
  return article.hero && typeof article.hero === 'object' ? article.hero.url || undefined : undefined
}
export async function ArticleFrame({children}: {children: ReactNode}) {
  return <div className="site-content">
    <main id="learner-main" tabIndex={-1} className="site-wrap article-main">{children}</main>
  </div>
}
export async function ArticleList({topic, q = '', params}: {topic?: string; q?: string; params?: SearchParams}) {
  if (topic && !articleTopics.includes(topic as typeof articleTopics[number])) notFound()
  const articles = await readArticles(await sitePayload())
  const previews = articles.map(({id, sourceId, title, topic, publishedAt}) => ({id, sourceId, title, topic, publishedAt}))
  return <ArticleFrame>
    <h1>מאמרים</h1>
    <ArticleSearch key={JSON.stringify([topic, q])} articles={previews} topics={articleTopics} initialQuery={q} initialTopic={topic} params={params}/>
  </ArticleFrame>
}
export {ArticleCards} from './article-cards'
export async function loadArticle(id: string) {
  if (!validArticleSourceId(Number(id)) || String(Number(id)) !== id) return null
  return (await (await sitePayload()).find({collection: 'site-articles', overrideAccess: false, draft: false,
    limit: 1, depth: 1, where: {sourceId: {equals: Number(id)}}})).docs[0] || null
}
export async function ArticleBody({article}: {article: SiteArticle}) {
  const assets = await resolveArticleAssets(await sitePayload(), article.assets)
  return <article>
    <header><Link href={'/articles?topic=' + encodeURIComponent(article.topic)}>{article.topic}</Link>
      <h1 id="article-title"><ArticleTitle title={article.title}/></h1>
      <ArticleByline updatedAt={article.updatedAt}/>
    </header>
    {heroURL(article) && <img className="article-hero" src={heroURL(article)} alt="" width="1200" height="700"/>}
    <div className="article-body" dangerouslySetInnerHTML={{__html: articleHTML(article.body, assets)}}/>
  </article>
}
