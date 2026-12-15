import type { MetadataRoute } from 'next'
import { appEnvironment } from '../staging/environment.ts'

// Staging and local development must never be indexed. Production disallows
// private/learner areas; landing page indexing is controlled via noindex meta.
export function robotsPolicy(env = process.env): MetadataRoute.Robots {
  if (appEnvironment(env) === 'production') {
    return {
      sitemap: new URL('/sitemap.xml', env.SERVER_URL || env.NEXT_PUBLIC_SERVER_URL || 'https://gameofcreation.tech').href,
      rules: [{
        userAgent: '*',
        disallow: ['/admin', '/api', '/learn', '/login', '/emails'],
      }],
    }
  }
  return {rules: [{userAgent: '*', disallow: '/'}]}
}
