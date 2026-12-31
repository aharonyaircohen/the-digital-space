import {readFile} from 'node:fs/promises'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

// Pass a native path: Next rewrites URL asset expressions during bundling.
const directory = path.dirname(fileURLToPath(import.meta.url))
export const readOfferingSQL = () => readFile(path.join(directory, 'schema.sql'), 'utf8')

export const readApprovedManifestSQL = () => readFile(path.join(directory, 'approved-manifests.sql'), 'utf8')

export const readGrowMakeSchema = () => readFile(path.join(directory, 'grow-make-schema.sql'), 'utf8')

export const readPartialCouponsSQL = () => readFile(path.join(directory, 'partial-coupons.sql'), 'utf8')
