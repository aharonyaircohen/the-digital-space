'use client'
import { useEffect, useState } from 'react'

export function GoogleAdminLogout() {
  const [ready,setReady]=useState(false)
  const [busy,setBusy]=useState(false)
  const [failed,setFailed]=useState(false)
  useEffect(()=>setReady(true),[])
  async function leave() {
    if (!ready || busy) return
    setBusy(true)
    setFailed(false)
    try {
      const response=await fetch('/admin/auth/google/logout',{method:'POST',credentials:'same-origin',cache:'no-store'})
      if (!response.ok) throw new Error('Could not revoke admin')
      window.location.replace('/admin/login')
    } catch { setFailed(true) } finally { setBusy(false) }
  }
  return <>
    <button type="button" disabled={!ready || busy} onClick={leave}>יציאה מניהול</button>
    {failed && <p role="alert">היציאה לא הושלמה. כדאי לנסות שוב.</p>}
  </>
}
