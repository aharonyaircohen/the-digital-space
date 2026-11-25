'use client'

import type { ReactNode } from 'react'
import { AppRouterCacheProvider } from '@mui/material-nextjs/v16-appRouter'
import { createTheme, ThemeProvider } from '@mui/material/styles'
import CssBaseline from '@mui/material/CssBaseline'
import rtlPlugin from '@mui/stylis-plugin-rtl'
import { prefixer } from 'stylis'

const theme = createTheme({
  direction: 'rtl',
  palette: {
    mode: 'light',
    primary: { main: '#184e5c', contrastText: '#ffffff' },
    background: { default: '#f6f7f3', paper: '#ffffff' },
    text: { primary: '#1b3135', secondary: '#415b5f' },
    divider: '#d6e1df',
  },
  shape: { borderRadius: 14 },
  typography: {
    fontFamily: 'Arial, Helvetica, sans-serif',
    h1: { fontWeight: 800, lineHeight: 1.15 },
    h2: { fontWeight: 700 },
    button: { fontWeight: 700, textTransform: 'none' },
  },
  components: {
    MuiButton: { defaultProps: { disableElevation: true } },
    MuiCssBaseline: {
      styleOverrides: {
        ':focus-visible': { outline: '3px solid #936513', outlineOffset: '3px' },
        'a, p, li, h1, h2, h3, pre': { overflowWrap: 'anywhere' },
      },
    },
  },
})

const cache = { key: 'mui-rtl', stylisPlugins: [prefixer, rtlPlugin] }

export function LearnerTheme({ children }: { children: ReactNode }) {
  return <AppRouterCacheProvider options={cache}>
    <ThemeProvider theme={theme}><CssBaseline />{children}</ThemeProvider>
  </AppRouterCacheProvider>
}
