import {publicPathIsVisible} from '../cms/public-routes'
import {homeContentPath, courseOverviewPath} from '../site/home'
import {readArticles} from '../site/articles'
import type {MetadataRoute} from 'next'
import {sitePayload} from '../site/data'
import {siteOrigin} from '../site/seo'
import {landingPath} from '../landing/site'
export const dynamic = 'force-dynamic'
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const payload = await sitePayload()
  const pages = await payload.find({collection: 'site-pages', overrideAccess: false, draft: false, pagination: false, depth: 0})
  const paths = new Map<string, {url: string; lastModified?: string}>()
  for (const path of [landingPath, '/about', '/articles', '/systems', '/systems/manual-ro-vortex']) paths.set(path, {url: new URL(path, siteOrigin()).href})
  for (const page of pages.docs) {
    if (page.path === courseOverviewPath) continue
    const path = page.path === homeContentPath ? '/' : page.path
    paths.set(path, {url: new URL(path, siteOrigin()).href, lastModified: page.updatedAt})
  }
  for (const article of await readArticles(payload)) {
    const path = '/articles/' + article.sourceId
    paths.set(path, {url: new URL(path, siteOrigin()).href, lastModified: article.updatedAt})
  }
  const entries = [...paths.entries()]
  const visible = await Promise.all(entries.map(([path]) => publicPathIsVisible(payload, path)))
  return entries.filter((_, index) => visible[index]).map(([, entry]) => entry)
}
