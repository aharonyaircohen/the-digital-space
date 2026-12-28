import type {Pool} from '../database/transaction.ts'
import {chronicDehydrationOpenEnabled, chronicDehydrationSlug} from './chronic-dehydration-policy.ts'
import {activationReady} from '../waitlist/policy.ts'
import {publicCourse} from '../waitlist/postgres.ts'
export async function chronicReferralAvailable(pool: Pool, slug: string) {
  if (slug !== chronicDehydrationSlug || !chronicDehydrationOpenEnabled() || !activationReady()) return false
  const target = await publicCourse(pool, 'mayim-marvim')
  return target?.mode === 'waitlist'
}
