import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

export const validGrowToken = (token: string) => /^[a-f0-9]{64}$/.test(token)
export const newGrowToken = () => randomBytes(32).toString('hex')
export const growHash = (token: string | Uint8Array) => createHash('sha256').update(token).digest('hex')

export function matchesGrowHash(token: string, stored: string | undefined) {
  const valid = typeof stored === 'string' && validGrowToken(stored)
  return timingSafeEqual(Buffer.from(growHash(token), 'hex'), valid ? Buffer.from(stored, 'hex') : Buffer.alloc(32)) && valid
}
