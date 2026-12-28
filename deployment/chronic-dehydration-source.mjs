import {readFileSync, readdirSync} from 'node:fs'
import {isDeepStrictEqual} from 'node:util'
import {FIXTURE_FILES, makeFullCoursePlan, sha256} from '../staging/chronic-dehydration-full-plan.mjs'

export function verifyChronicDehydrationSources(fixtures, manifest) {
  const names = Object.keys(fixtures).sort()
  if (!isDeepStrictEqual(names, [...FIXTURE_FILES].sort()) ||
    !isDeepStrictEqual(Object.keys(manifest.files ?? {}).sort(), names)) throw new Error('SOURCE_FILE_MISMATCH')
  if (names.some(name => sha256(fixtures[name]) !== manifest.files[name])) throw new Error('SOURCE_HASH_MISMATCH')
}

// Read only the pinned repository sources; never fetch content at deploy time.
export function loadChronicDehydrationPlan() {
  const directory = new URL('../staging/content/chronic-dehydration-1/lessons/', import.meta.url)
  const manifest = JSON.parse(readFileSync(new URL('manifest.json', directory), 'utf8'))
  const names = readdirSync(directory).filter(name => name.endsWith('.md')).sort()
  const fixtures = Object.fromEntries(names.map(name => [name, readFileSync(new URL(name, directory), 'utf8')]))
  verifyChronicDehydrationSources(fixtures, manifest)
  return makeFullCoursePlan(fixtures)
}
