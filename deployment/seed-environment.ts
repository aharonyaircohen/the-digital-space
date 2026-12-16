import {appEnvironment} from '../staging/environment.ts'

// Deploy authorization is explicit and unavailable to local proofs or app startup.
export function deploySeedEnvironment() {
  const mode = appEnvironment()
  if (!['staging', 'production'].includes(mode) || process.env.RENDER !== 'true'
    || process.env.NODE_ENV !== 'production' || process.env.PAYLOAD_DROP_DATABASE === 'true') {
    throw new Error('CMS deploy seed requires non-destructive Render staging or production')
  }
  return mode
}
