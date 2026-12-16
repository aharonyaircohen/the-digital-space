import {BrandFooter} from './brand-footer'
import Link from 'next/link'
/* eslint-disable @next/next/no-img-element */
import type {ReactNode} from 'react'
import type {SiteArticle} from '../payload-types'
import {SiteHeader} from '../app/(learner)/_components/site-header'
import {loadSiteMenu, sitePayload} from './data'
import {ContentMenu} from './renderer'
import {articleHTML, articleTopics, readArticles, validArticleSourceId} from './articles'
import {notFound} from 'next/navigation'
import './site.css'
import './articles.css'

export function heroURL(article: SiteArticle) {
  return article.hero && typeof article.hero === 'object' ? article.hero.url || undefined : undefined
}
export async function ArticleFrame({children}: {children: ReactNode}) {
  const menu = await loadSiteMenu('primary')
  return <div className="site-content">
    <SiteHeader wide publicPreview/>
    <div className="site-wrap"><ContentMenu menu={menu}/></div>
    <main id="learner-main" tabIndex={-1} className="site-wrap article-main">{children}</main>
    <BrandFooter/>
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
    <ul className="article-list">{articles.map(a => <li key={a.id}>
      <Link href={'/articles/' + a.sourceId}>
        {heroURL(a) && <img src={heroURL(a)} alt="" width="320" height="220" loading="lazy"/>}
        <h2>{a.title}</h2><span>{a.topic}</span> · <time dateTime={a.publishedAt}>{a.publishedAt.slice(0, 10)}</time>
      </Link>
    </li>)}</ul>
  </ArticleFrame>
}
export async function loadArticle(id: string) {
  if (!validArticleSourceId(Number(id)) || String(Number(id)) !== id) return null
  return (await (await sitePayload()).find({collection: 'site-articles', overrideAccess: false, draft: false,
    limit: 1, depth: 1, where: {sourceId: {equals: Number(id)}}})).docs[0] || null
}
export function ArticleBody({article}: {article: SiteArticle}) {
  return <article>
    <header><Link href={'/articles?topic=' + encodeURIComponent(article.topic)}>{article.topic}</Link>
      <h1>{article.title}</h1><time dateTime={article.publishedAt}>{article.publishedAt.slice(0, 10)}</time>
    </header>
    {heroURL(article) && <img className="article-hero" src={heroURL(article)} alt="" width="1200" height="700"/>}
    <div className="article-body" dangerouslySetInnerHTML={{__html: articleHTML(article.body,
      article.assets && typeof article.assets === 'object' && !Array.isArray(article.assets) ? article.assets as Record<string, string> : {})}}/>
  </article>
}
