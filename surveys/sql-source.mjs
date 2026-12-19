import {readFile} from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const directory = path.dirname(fileURLToPath(import.meta.url))

// Next supplies its own URL implementation for asset expressions. Pass a native
// filesystem path to fs, as payload.config.ts already does for project paths.
export function readSurveySQL(filename) {
  if (!['phase2.sql', 'constraints.sql'].includes(filename)) throw new Error('Unknown survey SQL source')
  return readFile(path.join(directory, filename), 'utf8')
}
