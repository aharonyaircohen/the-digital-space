import type { ThemeOptions } from '@mui/material/styles'

/** Numeric adapter for MUI color arithmetic (var() is not an augmentColor input).
 * CSS roles live in tokens.css; parity for each scheme is enforced in tests.
 * Keep omitted shades omitted so MUI retains its original derived colors.
 */
export const learnerMuiColorSchemes = {
  light: {
    palette: {
      primary: { main: '#8c482b', contrastText: '#f6eddc' },
      background: { default: '#efe9db', paper: '#efe9db' },
      text: { primary: '#182b24', secondary: '#4d625a' },
      divider: '#dcd4c2',
      error: { main: '#8c482b' },
    },
  },
  dark: {
    palette: {
      primary: { main: '#f1b875', dark: '#d49a58', contrastText: '#1a140a' },
      background: { default: '#101b18', paper: '#efe9db' },
      text: { primary: '#f6eddc', secondary: '#b9c7b9' },
      divider: 'rgba(195,218,201,.18)',
      error: { main: '#e08a6a' },
    },
  },
} satisfies NonNullable<ThemeOptions['colorSchemes']>
