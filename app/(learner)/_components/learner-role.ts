/** Pure auth predicate for chrome that must not redirect guests or admins. */
export function isSignedInLearner(user: { role?: string | null } | null | undefined): boolean {
  return user?.role === 'learner'
}
