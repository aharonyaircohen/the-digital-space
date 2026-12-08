'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import Button from '@mui/material/Button'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import { accountCopy } from './account-copy.ts'
import { validateDisplayName } from './account-name-validation.ts'

const copy = accountCopy.nameEdit
const focusRing = { '&.Mui-focusVisible': { outline: '3px solid var(--focus)', outlineOffset: 3 } } as const

/** Client island for the name card; the account page itself stays a server component. */
export function AccountNameEditor({ initialName }: { initialName: string }) {
  const router = useRouter()
  const savedName = initialName
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(initialName)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const editRef = useRef<HTMLButtonElement | null>(null)
  const focusEditAfter = useRef(false)

  // Keyboard moves into the input on edit, and back to the edit control on
  // save/cancel. The focus request survives the refresh re-render.
  useEffect(() => {
    if (editing) {
      // Attribute set here so MUI's slot props stay within their typed props.
      inputRef.current?.setAttribute('data-testid', 'account-name-input')
      inputRef.current?.focus()
      inputRef.current?.select()
    } else if (focusEditAfter.current) {
      focusEditAfter.current = false
      editRef.current?.focus()
    }
  }, [editing])

  function openEditor() {
    setValue(savedName)
    setError(null)
    setEditing(true)
  }

  function cancel() {
    focusEditAfter.current = true
    setError(null)
    setEditing(false)
  }

  async function save() {
    if (busy) return
    const checked = validateDisplayName(value)
    if (!checked.ok) {
      setError(copy.errors[checked.code])
      return
    }
    setBusy(true)
    setError(null)
    try {
      const response = await fetch('/account/name', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: checked.value }),
      })
      if (!response.ok) {
        const outcome = await response.json().catch(() => ({})) as Record<string, unknown>
        const message = typeof outcome.error === 'string' ? outcome.error : copy.genericError
        setError(message)
        return
      }
      focusEditAfter.current = true
      setEditing(false)
      // Refreshes the account page, the server-rendered header and the mobile
      // drawer (both read loadLearnerNav) without a client-side navigation.
      router.refresh()
    } catch {
      setError(copy.requestError)
    } finally {
      setBusy(false)
    }
  }

  if (!editing) {
    return <>
      <Typography component="p" data-testid="account-name-value" sx={{
        fontFamily: 'var(--font-heading)', fontWeight: 500, fontSize: 'var(--fs-h2)', lineHeight: 'var(--lh-heading)',
      }}>{savedName || accountCopy.emptyName}</Typography>
      <Button ref={editRef} data-testid="account-name-edit" type="button" variant="outlined"
        aria-label={copy.editLabel} onClick={openEditor} sx={{ minHeight: 44, minWidth: 88, mt: 1.25, ...focusRing }}>
        {copy.editLabel}
      </Button>
    </>
  }

  return <Stack spacing={1} sx={{ maxWidth: { xs: '100%', sm: 420 }, mt: 0.5 }}>
    {/* Static label above the field, as in the portal's other forms: MUI's
        floating/notched label used to sit on the outlined input's top border. */}
    <Typography component="label" htmlFor="account-name-input" sx={{
      display: 'block', fontSize: 'var(--fs-body)', lineHeight: 'var(--lh-body)',
      fontWeight: 700, color: 'text.primary',
    }}>{copy.inputLabel}</Typography>
    <TextField
      id="account-name-input"
      value={value}
      onChange={event => { setValue(event.target.value); setError(null) }}
      error={Boolean(error)}
      disabled={busy}
      autoComplete="name"
      inputRef={inputRef}
      helperText={copy.helpText}
      slotProps={{
        htmlInput: { 'aria-describedby': 'account-name-help account-name-feedback' },
        formHelperText: { id: 'account-name-help' },
      }}
    />
    <NameFeedback error={error} />
    <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', gap: 1, '& .MuiButton-root': { minHeight: 44, minWidth: 88 } }}>
      <Button data-testid="account-name-save" type="button" variant="contained" onClick={() => void save()}
        disabled={busy} sx={focusRing}>{busy ? copy.saving : copy.save}</Button>
      <Button data-testid="account-name-cancel" type="button" variant="outlined" onClick={cancel}
        disabled={busy} sx={focusRing}>{copy.cancel}</Button>
    </Stack>
  </Stack>
}

/** Live region always present so a later error is announced by assistive tech. */
function NameFeedback({ error }: { error: string | null }) {
  return <Typography component="p" id="account-name-feedback" data-testid="account-name-feedback"
    role="alert" aria-live="assertive" aria-atomic="true" sx={{ minHeight: 0, m: 0, color: 'var(--terra)', fontWeight: error ? 700 : 400 }}>
    {error}
  </Typography>
}
