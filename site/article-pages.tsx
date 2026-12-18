import Link from 'next/link'
import {ArticleByline} from './article-byline'
import {ArticleTitle} from './article-title'
/* eslint-disable @next/next/no-img-element */
import type {ReactNode} from 'react'
import type {SiteArticle} from '../payload-types'
import {sitePayload} from './data'
import {articleHTML, articleTopics, readArticles, resolveArticleAssets, validArticleSourceId} from './articles'
import {notFound} from 'next/navigation'
import {articlePreviewURL} from './article-preview'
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
export async function ArticleList({topic}: {topic?: string}) {
  if (topic && !articleTopics.includes(topic as typeof articleTopics[number])) notFound()
  const articles = await readArticles(await sitePayload(), topic)
  return <ArticleFrame>
    <h1>מאמרים</h1>
    <nav className="article-topics" aria-label="מאמרים">
      <Link href="/articles" aria-current={!topic ? 'page' : undefined}>מאמרים</Link>
      {articleTopics.map(t => <Link key={t} href={'/articles?topic=' + encodeURIComponent(t)} aria-current={topic === t ? 'page' : undefined}>{t}</Link>)}
    </nav>
    <ArticleCards articles={articles}/>
  </ArticleFrame>
}
export function ArticleCards({articles}: {articles: SiteArticle[]}) {
  return <ul className="article-list">{articles.map(a => <li key={a.id}>
      <Link href={'/articles/' + a.sourceId}>
        <div className="article-preview"><img src={articlePreviewURL(a.topic)} alt="" width="800" height="500" loading="lazy"/></div>
        <h2><ArticleTitle title={a.title}/></h2><span>{a.topic}</span> · <time dateTime={a.publishedAt}>{a.publishedAt.slice(0, 10)}</time>
      </Link>
    </li>)}</ul>
}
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
