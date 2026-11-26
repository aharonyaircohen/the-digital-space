'use client'
import { useActionState } from 'react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Link from '@mui/material/Link'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import type { readNativeProgress } from './learner-progress-native'

type Progress = NonNullable<Awaited<ReturnType<typeof readNativeProgress>>>
type Notice = 'idle' | 'marked' | 'unmarked' | 'invalid' | 'unavailable' | 'retry'
export type ProgressActionState = {notice:Notice; progress:Progress|null}
const messages: Record<Notice,string> = {
  idle:'',
  marked:'השיעור סומן כהושלם.',
  unmarked:'הסימון הוסר.',
  invalid:'לא ניתן לעדכן את ההתקדמות. יש לרענן ולנסות שוב.',
  unavailable:'ההתקדמות אינה זמינה כרגע.',
  retry:'לא ניתן לאשר את העדכון כרגע. כדאי לרענן את הדף ולבדוק את מצב השיעור.',
}

export function ProgressControls({action,initial,lessons,courseId}:{
  action:(previous:ProgressActionState, data:FormData)=>Promise<ProgressActionState>
  initial:Progress; lessons:{id:number; title:string}[]; courseId:number
}) {
  const [state,dispatch,pending] = useActionState(action,{notice:'idle',progress:initial} as ProgressActionState)
  const progress = state.progress
  return <Stack component="section" aria-label="התקדמות בקורס" sx={{mt:3,gap:1.5}} dir="rtl">
    <Typography component="h2" variant="h6">התקדמות בקורס</Typography>
    <Typography>בדיקה בנתוני דמה בלבד</Typography>
    {progress && <>
      <Typography>הושלמו {progress.done.length} מתוך {progress.total} שיעורים</Typography>
      {progress.target?.kind === 'lesson' && <Link sx={{minHeight:44,display:'inline-flex',alignItems:'center'}}
        href={`/learn/${courseId}/${progress.target.id}`}>לשיעור הבא שטרם הושלם</Link>}
      {progress.target?.kind === 'course' && <Typography>כל השיעורים הושלמו</Typography>}
      <form action={dispatch} aria-busy={pending || undefined}>
        <Box component="ul" sx={{m:0,pl:2}}>
          {lessons.map(({id,title}) => {
            const done = progress.done.includes(id)
            const text = done ? 'ביטול השלמה' : 'סימון כהושלם'
            return <Box component="li" key={id} sx={{my:0.75}}>
              <Box component="span" sx={{mr:1}}>{title}</Box>
              <Button type="submit" name="change" value={`${done ? 'unmark' : 'mark'}:${id}`} aria-label={`${text}: ${title}`}
                disabled={pending} variant="outlined" sx={{minHeight:44}}>{text}</Button>
            </Box>
          })}
        </Box>
      </form>
    </>}
    <Typography role="status">{pending ? 'מעדכנים התקדמות…' : messages[state.notice]}</Typography>
  </Stack>
}
