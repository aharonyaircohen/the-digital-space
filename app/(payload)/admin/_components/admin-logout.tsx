'use client'

import {useState} from 'react'
import {logoutLearner} from '../../../../auth/learner-logout'

/** Separate presentation keeps learner logout copy and session invalidation intact. */
export function AdminLogoutButton() {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  async function logout() {
    if (busy) return
    setBusy(true)
    setFailed(false)
    try {
      await logoutLearner(path => fetch(path, {method: 'POST', credentials: 'same-origin', cache: 'no-store'}))
      window.location.replace('/admin/login')
    } catch {setFailed(true); setBusy(false)}
  }
  return <><button type="button" disabled={busy} onClick={logout}>{busy ? 'Logging out…' : 'Log out'}</button>
    {failed && <p role="alert">Could not log out. Try again.</p>}</>
}
