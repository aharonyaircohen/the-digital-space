import type { MetadataRoute } from 'next'
import { appEnvironment } from '../staging/environment.ts'

// Staging and local development must never be indexed. Production keeps its
// existing permissive policy; individual landing pages already set noindex.
export function robotsPolicy(env = process.env): MetadataRoute.Robots {
  if (appEnvironment(env) === 'production') {
    return {rules: [{userAgent: '*', allow: '/'}]}
  }
  return {rules: [{userAgent: '*', disallow: '/'}]}
}
