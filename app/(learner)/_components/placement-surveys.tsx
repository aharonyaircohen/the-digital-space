import Paper from '@mui/material/Paper'
import Typography from '@mui/material/Typography'
import type {readPlacement} from '../../../surveys/runtime'
import {CourseSurvey} from './course-survey'

type Data = NonNullable<Awaited<ReturnType<typeof readPlacement>>>
export function PlacementSurveys({surveys, onComplete}: {surveys: Data[]; onComplete?: () => void}) {
  return <>{surveys.map(({placement:p,response}) => response
    ? <Paper key={p.id} variant="outlined" sx={{p: {xs:2,sm:3},mb:3}}>
      <Typography component="h2" variant="h5">{response.title}</Typography>
      {(response.questions as {label:string}[]).map((question,index)=><Typography key={index} sx={{mt:1,whiteSpace:'pre-wrap'}}>{question.label}: {String(response.answers?.[index] ?? '')}</Typography>)}
    </Paper>
    : <CourseSurvey key={`${p.id}:${p.token}`} assignment={p.id} courseId={p.course_id ?? 0} stage={p.stage==='after'?'after':'before'} questions={p.raw_questions} version={p.token} allowSkip={!p.required} envelope={{title:p.title,intro:p.intro,thanks:p.thanks,submitLabel:p.submit_label}} onComplete={onComplete} />)}</>
}
