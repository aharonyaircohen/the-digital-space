'use client'

import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Card from '@mui/material/Card'
import CardContent from '@mui/material/CardContent'
import Drawer from '@mui/material/Drawer'
import Link from '@mui/material/Link'
import ListItemButton from '@mui/material/ListItemButton'
import Paper from '@mui/material/Paper'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import Tooltip from '@mui/material/Tooltip'
import { createRoot, type Root } from 'react-dom/client'
import { CheckMark } from '../app/(learner)/_components/lesson-card'
import { LearnerTheme, ThemeModeSelect } from '../app/(learner)/_components/learner-theme'

const user = { name: 'מילגה לדוגמה', email: 'learner@example.com' }
const courses = [
  { id: 5, title: 'קורס ראשון לדוגמה' },
  { id: 12, title: 'קורס שני לדוגמה' },
]

function Fixture() {
  return <LearnerTheme>
    <Tooltip open title="Tooltip contrast fixture" slotProps={{ popper: { disablePortal: true } }}><button type="button">Tooltip trigger</button></Tooltip>
    <div data-testid="night-frame" style={{ background: 'var(--night)', color: 'var(--on-night)', padding: 24 }}>
      <Link href="#night" underline="hover" data-testid="night-link" sx={{ color: 'var(--on-night)' }}>קישור על הלילה</Link>
      <Button data-testid="night-button" variant="outlined">כפתור על הלילה</Button>
      <Box data-testid="theme-control-shell" sx={{ display: 'inline-flex', my: 1 }}><ThemeModeSelect testIdPrefix="shell" /></Box>
      <Card variant="outlined" data-testid="course-card">
        <CardContent>
          <ListItemButton selected data-testid="selected-lesson" sx={{
            '&.Mui-selected': { bgcolor: 'var(--tds-lesson-selected, var(--learner-lesson-selected-fallback))' },
            '&.Mui-selected:hover': { bgcolor: 'var(--tds-lesson-selected-hover, var(--learner-lesson-selected-hover-fallback))' },
          }}>
            <Typography component="span" data-testid="selected-lesson-title">QA 1</Typography>
            <Typography component="span" variant="caption" color="text.secondary" data-testid="selected-lesson-duration">01:23</Typography>
          </ListItemButton>
          <Box data-testid="selected-hover-surface" sx={{ bgcolor: 'var(--tds-lesson-selected-hover, var(--learner-lesson-selected-hover-fallback))' }} />
          <span data-testid="completion-mark"><CheckMark /></span>
          <Typography data-testid="course-type" component="p" color="text.secondary">קורס טקסט ומסמכים</Typography>
          <Typography data-testid="course-title" component="h2" variant="h6">קורס ראשון לדוגמה</Typography>
          <Typography data-testid="course-description" color="text.secondary">תיאור סינתטי של הקורס לצילום המסך.</Typography>
          <Typography data-testid="survey-progress" component="p" role="status" sx={{ fontSize: '0.875rem', color: 'text.secondary' }}>נענו 0 מתוך 5</Typography>
          <Button data-testid="paper-text-button" variant="text">דילוג והמשך לקורס</Button>
          <Link href="#lesson" underline="hover" data-testid="paper-link">שיעור ראשון לדוגמה</Link>
          <Box data-testid="theme-control-paper" sx={{ display: 'inline-flex', mt: 1 }}><ThemeModeSelect testIdPrefix="paper" /></Box>
        </CardContent>
      </Card>
      <Paper variant="outlined" data-testid="input-paper" sx={{ p: 2, mt: 2 }}>
        <TextField data-testid="input-default" label="כתובת אימייל" name="email" defaultValue="learner@example.com" fullWidth />
        <TextField data-testid="input-hover" label="שדה ריחוף" name="hover" defaultValue="hover" fullWidth sx={{ mt: 2 }} />
        <TextField data-testid="input-focus" label="שדה מיקוד" name="focus" defaultValue="focus" fullWidth sx={{ mt: 2 }} />
        <TextField data-testid="input-error" label="שדה שגיאה" name="error" defaultValue="error" error helperText="יש לתקן את השדה" fullWidth sx={{ mt: 2 }} />
        <TextField data-testid="input-disabled" label="שדה מושבת" name="disabled" defaultValue="disabled" disabled fullWidth sx={{ mt: 2 }} />
      </Paper>
      <Drawer open anchor="left" variant="persistent" slotProps={{ paper: { id: 'lesson-drawer', sx: { p: 2, width: 280, position: 'relative' } } }}>
        <Typography data-testid="drawer-email" dir="ltr" variant="caption" color="text.secondary">{user.email}</Typography>
        <Button data-testid="drawer-home-button" href="/learn">הקורסים שלי</Button>
        <Button data-testid="drawer-course-link" href="/learn/5" sx={{ color: 'text.secondary' }}>{courses[0].title}</Button>
      </Drawer>
    </div>
  </LearnerTheme>
}

let root: Root | null = null

export function mount(container: HTMLElement) {
  root = createRoot(container)
  root.render(<Fixture />)
}

export function unmount() {
  root?.unmount()
  root = null
}
