import type { ThemeOptions } from '@mui/material/styles'

/** Numeric adapter for MUI color arithmetic (var() is not an augmentColor input).
 * CSS roles live in tokens.css; parity for each scheme is enforced in tests.
 * Keep omitted shades omitted so MUI retains its original derived colors.
 */
export const learnerMuiColorSchemes = {
  light: {
    palette: {
      primary: { main: '#6d28d9', contrastText: '#f6f4fa' },
      background: { default: '#ede8f6', paper: '#ede8f6' },
      text: { primary: '#141033', secondary: '#474069' },
      divider: '#d3c8e8',
      error: { main: '#8c482b' },
    },
  },
  dark: {
    palette: {
      primary: { main: '#fbbf24', dark: '#c98a3f', contrastText: '#181004' },
      background: { default: '#090c1c', paper: '#ede8f6' },
      text: { primary: '#f6f4fa', secondary: '#b9b3d6' },
      divider: 'rgba(196,163,255,.28)',
      error: { main: '#e08a6a' },
    },
  },
} satisfies NonNullable<ThemeOptions['colorSchemes']>
