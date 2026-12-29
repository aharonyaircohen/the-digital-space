import {EmphasisText} from '../../../site/emphasis'
import Paper from '@mui/material/Paper'
import Typography from '@mui/material/Typography'
import Button from '@mui/material/Button'
import {chronicDehydrationCopy as copy} from '../../../site/chronic-dehydration-draft-copy'
export function CourseWaitlistReferral() {
  return <Paper variant="outlined" data-water-referral sx={{p: {xs: 2, sm: 3}, my: 3, maxWidth: 'var(--reading)', width: '100%', boxSizing: 'border-box', alignSelf: 'start'}}>
    <Typography component="h2" variant="h6"><EmphasisText text={copy['referral.title']}/></Typography>
    <Typography sx={{my: 2}}><EmphasisText text={copy['referral.body']}/></Typography>
    <Button href="/courses/mayim-marvim/waitlist?source=course_page" variant="outlined" sx={{minHeight: 44}}><EmphasisText text={copy['referral.button']}/></Button>
  </Paper>
}
