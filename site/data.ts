import {normalizePublicString} from './public-text'
import {publicPathIsVisible} from '../cms/public-routes'
import {cache} from 'react'
import {connection} from 'next/server'
import {getPayload} from 'payload'
import config from '@payload-config'
import {homeContentPath} from './home'
import {approvedSitePage} from './page-copy'
import {readArticles} from './articles'
import {readCatalogEntries} from './catalog'

export const sitePayload = cache(async () => {
  await connection()
  return getPayload({config})
})
export const loadSitePage = cache(async (path: string) => {
  const payload = await sitePayload()
  const result = await payload.find({collection: 'site-pages', overrideAccess: false, draft: false,
    depth: 0, limit: 1, where: {path: {equals: path === '/' ? homeContentPath : path}}})
  const page = result.docs[0] ?? null
  return page ? approvedSitePage(path, page) : page
})
export const loadSiteMenu = cache(async (key: string) => {
  const payload = await sitePayload()
  const result = await payload.find({collection: 'site-menus', overrideAccess: false, draft: false,
    depth: 0, limit: 1, where: {key: {equals: key}}})
  const menu = result.docs[0]
  if (!menu) return null
  const visible = await Promise.all(menu.links.map(link => publicPathIsVisible(payload, link.href)))
  return {...menu, links: menu.links.filter((_, index) => visible[index]).map(link => ({...link, label: normalizePublicString(link.label)}))}
})
export async function loadCatalogEntries(path?: string) {
  const payload = await sitePayload()
  return readCatalogEntries(payload, path === '/' ? 'home' : 'courses')
}

export async function loadSiteSystems() {
  const payload = await sitePayload()
  return (await payload.find({collection: 'site-systems', overrideAccess: false, draft: false, depth: 0, pagination: false, sort: 'id'})).docs
}

export const loadSiteSystem = cache(async (slug: string) => {
  const payload = await sitePayload()
  return (await payload.find({collection: 'site-systems', overrideAccess: false, draft: false, depth: 0,
    limit: 1, where: {slug: {equals: slug}}})).docs[0] ?? null
})

export const loadSiteJourney = cache(async (slug: string) => {
  const payload = await sitePayload()
  if (!await publicPathIsVisible(payload, `/courses/${slug}`)) return null
  return (await payload.find({collection: 'site-journeys', overrideAccess: false, draft: false,
    depth: 0, limit: 1, where: {slug: {equals: slug}}})).docs[0] ?? null
})

export async function loadLatestArticles() {
  return readArticles(await sitePayload(), undefined, 3)
}
