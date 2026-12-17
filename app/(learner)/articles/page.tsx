import type {Metadata} from 'next'
import {ArticleList} from '../../../site/article-pages'
import {siteOrigin} from '../../../site/seo'
export const dynamic = 'force-dynamic'
export const metadata: Metadata = {title: 'מאמרים', description: 'מים · תודעה · תזונה · בריאות',
  alternates: {canonical: new URL('/articles', siteOrigin()).href}}
export default async function Page({searchParams}: {searchParams: Promise<{topic?: string}>}) {
  return <ArticleList topic={(await searchParams).topic}/>
}
