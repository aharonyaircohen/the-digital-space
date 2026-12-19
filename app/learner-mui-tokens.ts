import type { ThemeOptions } from '@mui/material/styles'

/** Numeric adapter for MUI color arithmetic (var() is not an augmentColor input).
 * CSS roles live in tokens.css; parity for each scheme is enforced in tests.
 * Keep omitted shades omitted so MUI retains its original derived colors.
 */
export const learnerMuiColorSchemes = {
  light: {
    palette: {
      primary: { main: '#2a4d9c', contrastText: '#f4f3ef' },
      background: { default: '#f3f1ec', paper: '#f3f1ec' },
      text: { primary: '#161f3a', secondary: '#4c5675' },
      divider: '#d8d8e2',
      error: { main: '#8c482b' },
    },
  },
  dark: {
    palette: {
      primary: { main: '#f0b972', dark: '#c98f49', contrastText: '#1a140a' },
      background: { default: '#0b1021', paper: '#f3f1ec' },
      text: { primary: '#f4f3ef', secondary: '#adb6cf' },
      divider: 'rgba(184,196,232,.18)',
      error: { main: '#e08a6a' },
    },
  },
} satisfies NonNullable<ThemeOptions['colorSchemes']>
