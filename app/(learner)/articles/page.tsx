import type {Metadata} from 'next'
import {ArticleList} from '../../../site/article-pages'
import {firstParam, type SearchParams} from '../../../site/article-search-state'
import {metadataForContent} from '../../../site/seo'
export const dynamic = 'force-dynamic'
export const metadata: Metadata = metadataForContent({path: '/articles', title: 'מאמרים', description: 'מים · תודעה · תזונה · בריאות'})
export default async function Page({searchParams}: {searchParams: Promise<SearchParams>}) {
  const params = (await searchParams) || {}
  return <ArticleList topic={firstParam(params.topic)} q={firstParam(params.q) || ''} params={params}/>
}
