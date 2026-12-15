import {cache} from 'react'
import {connection} from 'next/server'
import {getPayload} from 'payload'
import config from '@payload-config'
import {courseContent, systemViewer, visibilityWhere} from '../content/visibility'

export const sitePayload = cache(async () => {
  await connection()
  return getPayload({config})
})
export const loadSitePage = cache(async (path: string) => {
  const payload = await sitePayload()
  const result = await payload.find({collection: 'site-pages', overrideAccess: false, draft: false,
    depth: 0, limit: 1, where: {path: {equals: path}}})
  return result.docs[0] ?? null
})
export const loadSiteMenu = cache(async (key: string) => {
  const payload = await sitePayload()
  const result = await payload.find({collection: 'site-menus', overrideAccess: false, draft: false,
    depth: 0, limit: 1, where: {key: {equals: key}}})
  return result.docs[0] ?? null
})
export async function loadCatalogEntries() {
  const payload = await sitePayload()
  // Public, explicitly opted-in metadata only. Never return course bodies,
  // lessons, payment configuration or enrollment information to the renderer.
  const result = await payload.find({collection: 'courses', overrideAccess: true, depth: 0, pagination: false,
    where: {and: [{'catalog.listed': {equals: true}}, visibilityWhere(courseContent, new Date(), systemViewer)]},
    select: {catalog: true}, sort: 'id'})
  return result.docs.flatMap(course => {
    const c = course.catalog
    return c?.title && c.href ? [{title: c.title, body: c.description, href: c.href, image: c.image, imageAlt: c.imageAlt}] : []
  })
}

export async function loadSiteSystems() {
  const payload = await sitePayload()
  return (await payload.find({collection: 'site-systems', overrideAccess: false, draft: false, depth: 0, pagination: false, sort: 'id'})).docs
}
