import {normalizeDisplayString} from '../shared/emphasis.ts'

/** Display-only punctuation and emphasis projection; never use when persisting CMS content. */
export function normalizePublicString(value: string): string {
  return normalizeDisplayString(value)
}
