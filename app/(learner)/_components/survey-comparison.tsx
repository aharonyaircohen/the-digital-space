import Box from '@mui/material/Box'
import Paper from '@mui/material/Paper'
import Table from '@mui/material/Table'
import TableBody from '@mui/material/TableBody'
import TableCell from '@mui/material/TableCell'
import TableContainer from '@mui/material/TableContainer'
import TableHead from '@mui/material/TableHead'
import TableRow from '@mui/material/TableRow'
import Typography from '@mui/material/Typography'
import type { SurveyComparison } from '../../../surveys/comparison'
import { SURVEY_COMPARISON_COPY } from './survey-comparison-copy'
import { SurveyComparisonFocus } from './survey-comparison-focus'

function valueLabel(value: number | null) {
  return value === null ? SURVEY_COMPARISON_COPY.unanswered : String(value)
}

function barWidth(value: number | null, min: number, max: number) {
  if (value === null || max <= min) return 0
  return ((value - min) / (max - min)) * 100
}

function ValueCell({value, min, max, side}: {value: number | null; min: number; max: number; side: 'opening' | 'closing'}) {
  const width = barWidth(value, min, max)
  const label = valueLabel(value)
  return <TableCell sx={{py: 1.5, verticalAlign: 'middle'}}>
    <Box sx={{display: 'flex', alignItems: 'center', gap: 1, minWidth: 0}}>
      <Box aria-hidden="true" sx={{flex: '1 1 auto', minWidth: {xs: 40, sm: 72}, height: 12, borderRadius: 'var(--r-lg)', bgcolor: 'action.hover', overflow: 'hidden'}}>
        {value !== null && <Box data-side={side} sx={{width: `${width}%`, height: '100%', bgcolor: side === 'opening' ? 'primary.light' : 'primary.main'}} />}
      </Box>
      <Typography component="span" sx={{minWidth: 24, textAlign: 'left', fontVariantNumeric: 'tabular-nums'}}>{label}</Typography>
    </Box>
  </TableCell>
}

export function SurveyComparisonSection({comparison}: {comparison: SurveyComparison}) {
  return <Paper component="section" id="survey-comparison" tabIndex={-1} dir="rtl" variant="outlined" sx={{p: {xs: 2, sm: 3}, mb: 3, scrollMarginTop: 96}}>
    <SurveyComparisonFocus />
    <Typography component="h2" variant="h5" sx={{mb: 1.5}}>{SURVEY_COMPARISON_COPY.heading}</Typography>
    {comparison.beforeMissing && <Typography sx={{mb: 2, color: 'text.secondary'}}>{SURVEY_COMPARISON_COPY.missingOpeningNote}</Typography>}
    <TableContainer>
      <Table aria-label={SURVEY_COMPARISON_COPY.heading} sx={{width: '100%', tableLayout: 'fixed', '& th, & td': {px: {xs: 0.5, sm: 2}, py: {xs: 1, sm: 1.5}}}}>
        <TableHead>
          <TableRow>
            <TableCell component="th" scope="col" sx={{fontWeight: 700, width: {xs: '34%', sm: '40%'}}}>{SURVEY_COMPARISON_COPY.questionLabel}</TableCell>
            <TableCell component="th" scope="col" sx={{fontWeight: 700, width: {xs: '33%', sm: '30%'}}}>{SURVEY_COMPARISON_COPY.openingLabel}</TableCell>
            <TableCell component="th" scope="col" sx={{fontWeight: 700, width: {xs: '33%', sm: '30%'}}}>{SURVEY_COMPARISON_COPY.closingLabel}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {comparison.pairs.map(pair => <TableRow key={`${pair.beforeIndex}-${pair.afterIndex}`}>
            <TableCell component="th" scope="row" sx={{fontWeight: 500, whiteSpace: 'normal', overflowWrap: 'anywhere'}}>
              {pair.label}
            </TableCell>
            <ValueCell value={pair.before} min={pair.min} max={pair.max} side="opening" />
            <ValueCell value={pair.after} min={pair.min} max={pair.max} side="closing" />
          </TableRow>)}
        </TableBody>
      </Table>
    </TableContainer>
  </Paper>
}
