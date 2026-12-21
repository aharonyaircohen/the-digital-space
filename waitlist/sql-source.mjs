import {readFile} from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
const directory = path.dirname(fileURLToPath(import.meta.url))
export const readWaitlistSQL = () => readFile(path.join(directory, 'schema.sql'), 'utf8')
