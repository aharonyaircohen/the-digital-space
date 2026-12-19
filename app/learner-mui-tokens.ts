import type { ThemeOptions } from '@mui/material/styles'

/** Numeric adapter for MUI color arithmetic (var() is not an augmentColor input).
 * CSS roles live in tokens.css; parity for each scheme is enforced in tests.
 * Keep omitted shades omitted so MUI retains its original derived colors.
 */
export const learnerMuiColorSchemes = {
  light: {
    palette: {
      primary: { main: '#4b44b8', contrastText: '#f6f4fa' },
      background: { default: '#f3f0f7', paper: '#f3f0f7' },
      text: { primary: '#181538', secondary: '#544d75' },
      divider: '#ddd6eb',
      error: { main: '#8c482b' },
    },
  },
  dark: {
    palette: {
      primary: { main: '#f4c37d', dark: '#c98a3f', contrastText: '#1a1309' },
      background: { default: '#090c1c', paper: '#f3f0f7' },
      text: { primary: '#f6f4fa', secondary: '#b9b3d6' },
      divider: 'rgba(196,163,255,.22)',
      error: { main: '#e08a6a' },
    },
  },
} satisfies NonNullable<ThemeOptions['colorSchemes']>
