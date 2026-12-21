import manualSource from '../content/manual-ro-vortex.json' with {type: 'json'}
import {hasForbiddenCopy} from './validation.ts'

// Aharon approved this exact source, including its measurement wording. This
// exception is confined to the article field of this one system, never metadata.
export function hasForbiddenSystemCopy(data: unknown, originalSlug?: unknown): boolean {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return hasForbiddenCopy(data)
  const record = data as Record<string, unknown>
  const slug = Object.hasOwn(record, 'slug') ? record.slug : originalSlug
  if (slug !== 'manual-ro-vortex' || record.article !== manualSource.markdown) return hasForbiddenCopy(data)
  const {article: approvedArticle, ...otherFields} = record
  void approvedArticle
  return hasForbiddenCopy(otherFields)
}
