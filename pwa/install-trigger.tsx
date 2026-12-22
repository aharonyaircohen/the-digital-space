'use client'

import {useId, useState} from 'react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import {useInstall} from './install-provider'

export function InstallTrigger() {
  const {kind, busy, install} = useInstall()
  const [hint, setHint] = useState(false)
  const id = useId()
  if (kind === 'hidden') return null
  return <Box sx={{textAlign: 'center', maxWidth: '100%', minWidth: 0}}>
    <Button variant="text" disabled={busy}
      aria-expanded={kind === 'ios' ? hint : undefined}
      aria-controls={kind === 'ios' ? id : undefined}
      aria-describedby={kind === 'ios' && hint ? id : undefined}
      onClick={() => {if (kind === 'ios') setHint(value => !value); else void install()}}
      sx={{minHeight: 44, minWidth: 44, color: 'var(--on-night-muted)', font: 'inherit', px: 1,
        '&:hover': {color: 'var(--on-night)'},
        '&:focus-visible': {outline: '3px solid var(--amethyst)', outlineOffset: 3}}}>
      התקנת האפליקציה
    </Button>
    {kind === 'ios' && hint && <Box id={id} role="status" aria-live="polite" dir="rtl"
      sx={{unicodeBidi: 'isolate', fontSize: '0.875rem', lineHeight: 1.7, color: 'var(--on-night)', maxWidth: '28ch', mx: 'auto'}}>
      ב-Safari: שיתוף ← הוספה למסך הבית
    </Box>}
  </Box>
}
