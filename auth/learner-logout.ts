// Every learner may have independent Google and native Payload cookies. Revoke both
// if present; a missing native session is an idempotent success, not a logout error.
export async function logoutLearner(post: (path: string) => Promise<Response>) {
  const google = await post('/auth/google/logout')
  if (!google.ok && google.status !== 404) throw new Error('Google logout failed')

  const native = await post('/api/users/logout')
  if (native.ok || native.status === 401) return
  if (native.status === 400) {
    // Payload 3.94.2 returns this precise REST error for a request with no user.
    const body = await native.json().catch(() => null)
    if (Array.isArray(body?.errors) && body.errors.length === 1 && body.errors[0]?.message === 'No User') return
  }
  throw new Error('Native logout failed')
}
