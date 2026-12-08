// Actual LearnerTheme + MUI controls; synthetic data, SSR effects never run.
'use strict'
exports.files = ['app/(learner)/_components/learner-theme.tsx']
// Next's cache flush hook needs the Next renderer. Identity wrapper lets Emotion
// emit the identical theme rules directly for this isolated static SSR comparison.
exports.mocks = { '@mui/material-nextjs/v16-appRouter': 'export const AppRouterCacheProvider=({children})=>children' }
exports.entry = `import React from 'react'; import {renderToStaticMarkup} from 'react-dom/server';
import Box from '@mui/material/Box'; import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox'; import Alert from '@mui/material/Alert';
import TextField from '@mui/material/TextField'; import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography'; import LinearProgress from '@mui/material/LinearProgress';
import {LearnerTheme, LearnerThemeControl} from './app/(learner)/_components/learner-theme';
module.exports=renderToStaticMarkup(<LearnerTheme><Box data-chi9-tokens-only data-fixture="palette" sx={{p:2}}>
<Typography color="text.primary">דוגמה</Typography><Typography color="text.secondary">דוגמה</Typography>
<LearnerThemeControl/><Button variant="contained">דוגמה</Button><Button variant="outlined">דוגמה</Button>
<Button disabled>דוגמה</Button><Checkbox defaultChecked/><Checkbox/><Checkbox disabled defaultChecked/>
<Alert severity="error">דוגמה</Alert><LinearProgress variant="determinate" value={45}/>
<Paper sx={{p:2}}><TextField label="דוגמה" defaultValue="sample"/>
<TextField label="דוגמה" error helperText="דוגמה"/><TextField disabled label="דוגמה"/></Paper>
{['primary.main','primary.dark','primary.light','primary.contrastText','error.main','error.dark','error.light',
'background.default','background.paper','divider','text.primary','text.secondary'].map(role=>
<Box key={role} data-palette-role={role} sx={{height:24,bgcolor:role}}/>)}
</Box></LearnerTheme>);`
