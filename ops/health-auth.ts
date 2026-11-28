import { createHash, timingSafeEqual } from 'node:crypto'

export function healthAuthorization(token: string | undefined, header: string | null) {
  if (!token) return 404
  const match = /^Bearer (\S+)$/i.exec(header ?? '')
  if (!match) return 401
  const digest = (value: string) => createHash('sha256').update(value).digest()
  return timingSafeEqual(digest(token), digest(match[1])) ? 200 : 401
}
