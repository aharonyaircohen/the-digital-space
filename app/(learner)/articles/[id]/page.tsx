import type {Metadata} from 'next'
import {notFound} from 'next/navigation'
import {ArticleBody, ArticleFrame, heroURL, loadArticle as readArticle} from '../../../../site/article-pages'
import {ArticleContinuation} from '../../../../site/article-continuation'
import {metadataForContent} from '../../../../site/seo'
import {cache} from 'react'
const loadArticle = cache(readArticle)
export const dynamic = 'force-dynamic'
type Props = {params: Promise<{id: string}>}
export async function generateMetadata({params}: Props): Promise<Metadata> {
  const a = await loadArticle((await params).id)
  if (!a) return metadataForContent({path: '/articles', title: 'מאמרים', robots: {index: false, follow: false}})
  return metadataForContent({path: '/articles/' + a.sourceId, title: a.title, seo: a.seo,
    publicBody: a.body, image: heroURL(a) ? {url: heroURL(a)!} : undefined,
    type: 'article', publishedTime: a.publishedAt || undefined})
}
export default async function Page({params}: Props) {
  const a = await loadArticle((await params).id)
  if (!a) notFound()
  return <ArticleFrame><ArticleBody article={a}/><ArticleContinuation article={a}/></ArticleFrame>
}
