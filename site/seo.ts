import type {Metadata} from 'next'
import {loadSitePage} from './data'
import {appEnvironment} from '../staging/environment'
export function siteOrigin() {
  return process.env.SERVER_URL || process.env.NEXT_PUBLIC_SERVER_URL || 'https://gameofcreation.tech'
}
export async function pageMetadata(path: string): Promise<Metadata> {
  const page = await loadSitePage(path)
  if (!page) return {robots: {index: false, follow: false}}
  const title = page.seo?.title || page.title
  const description = page.seo?.description || undefined
  const url = new URL(path, siteOrigin()).href
  const images = page.seo?.image ? [{url: page.seo.image}] : undefined
  return {title: {absolute: title}, description, alternates: {canonical: url},
    robots: {index: appEnvironment() === 'production', follow: appEnvironment() === 'production'},
    openGraph: {title, description, url, type: 'website', locale: 'he_IL', images},
    twitter: {card: images ? 'summary_large_image' : 'summary', title, description, images}}
}
