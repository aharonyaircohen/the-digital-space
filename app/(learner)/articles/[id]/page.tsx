import type {Metadata} from 'next'
import {notFound} from 'next/navigation'
import {ArticleBody, ArticleFrame, heroURL, loadArticle} from '../../../../site/article-pages'
import {ArticleContinuation} from '../../../../site/article-continuation'
import {siteOrigin} from '../../../../site/seo'
import {appEnvironment} from '../../../../staging/environment'
export const dynamic = 'force-dynamic'
type Props = {params: Promise<{id: string}>}
export async function generateMetadata({params}: Props): Promise<Metadata> {
  const a = await loadArticle((await params).id)
  if (!a) return {robots: {index: false, follow: false}}
  const title = a.seo?.title || a.title, description = a.seo?.description || undefined
  const url = new URL('/articles/' + a.sourceId, siteOrigin()).href
  const image = heroURL(a), images = image ? [{url: new URL(image, siteOrigin()).href}] : undefined
  return {title: {absolute: title}, description, alternates: {canonical: url},
    robots: {index: appEnvironment() === 'production', follow: appEnvironment() === 'production'},
    openGraph: {title, description, url, type: 'article', locale: 'he_IL', publishedTime: a.publishedAt, images},
    twitter: {card: images ? 'summary_large_image' : 'summary', title, description, images}}
}
export default async function Page({params}: Props) {
  const a = await loadArticle((await params).id)
  if (!a) notFound()
  return <ArticleFrame><ArticleBody article={a}/><ArticleContinuation article={a}/></ArticleFrame>
}
