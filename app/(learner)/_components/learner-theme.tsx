'use client'

import { createContext, useContext, type ReactNode } from 'react'
import { AppRouterCacheProvider } from '@mui/material-nextjs/v16-appRouter'
import { createTheme, ThemeProvider, useColorScheme, type ThemeOptions } from '@mui/material/styles'
import Box from '@mui/material/Box'
import CssBaseline from '@mui/material/CssBaseline'
import rtlPlugin from '@mui/stylis-plugin-rtl'
import { prefixer } from 'stylis'

const learnerOptions: ThemeOptions = {
  direction: 'rtl',
  palette: {
    mode: 'light',
    primary: { main: '#184f48', dark: '#123b36', contrastText: '#ffffff' },
    background: { default: '#fbfaf5', paper: '#ffffff' },
    text: { primary: '#172e2c', secondary: '#526b66' },
    divider: '#dce5dd',
  },
  shape: { borderRadius: 14 },
  typography: {
    fontFamily: 'system-ui, Arial, sans-serif',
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
}
const theme = createTheme(learnerOptions)
const { palette, ...sharedOptions } = learnerOptions
const previewTheme = createTheme({
  ...sharedOptions,
  cssVariables: { colorSchemeSelector: 'data' },
  colorSchemes: {
    light: { palette },
    dark: { palette: {
      primary: { main: '#a8d7c1', dark: '#84bca4', contrastText: '#102723' },
      background: { default: '#121c1c', paper: '#1d2b2a' },
      text: { primary: '#eff5ec', secondary: '#b7cbc4' },
      divider: '#475c56',
    } },
  },
  components: {
    ...sharedOptions.components,
    MuiCssBaseline: {
      styleOverrides: {
        '[data-dark]': {
          '--tds-focus-ring': '#efc573',
          '--tds-access-surface': '#263932',
          '--tds-lesson-badge': '#314943',
          '--tds-lesson-selected': '#314943',
          '--tds-lesson-selected-hover': '#38564d',
          '--tds-lesson-disabled': '#263932',
          '--tds-lesson-disabled-ink': '#b7cbc4',
        },
        ':focus-visible': { outline: '3px solid var(--tds-focus-ring, #936513)', outlineOffset: '3px' },
        'a, p, li, h1, h2, h3, pre': { overflowWrap: 'anywhere' },
      },
    },
  },
})
const PreviewThemeEnabled = createContext(false)
export const themeModeStorageKey = 'tdspace-preview-theme'

const cache = { key: 'mui-rtl', stylisPlugins: [prefixer, rtlPlugin] }

export function LearnerTheme({ children, previewEnabled = false }: { children: ReactNode; previewEnabled?: boolean }) {
  return <AppRouterCacheProvider options={cache}>
    <ThemeProvider theme={previewEnabled ? previewTheme : theme} defaultMode="system" modeStorageKey={themeModeStorageKey} disableTransitionOnChange>
      <PreviewThemeEnabled.Provider value={previewEnabled}><CssBaseline />{children}</PreviewThemeEnabled.Provider>
    </ThemeProvider>
  </AppRouterCacheProvider>
}

function ThemeModeSelect() {
  const { mode, setMode } = useColorScheme()
  return <Box component="select" aria-label="ערכת צבעים" disabled={mode === undefined} value={mode ?? 'system'}
    onChange={event => {
      const value = event.target.value
      if (value === 'system' || value === 'light' || value === 'dark') setMode(value)
    }}
    sx={{
      minHeight: 44, minWidth: 44, p: 0.75, font: 'inherit', fontSize: '0.875rem',
      bgcolor: 'background.paper', color: 'text.primary', border: 1, borderColor: 'divider', borderRadius: 1.25,
    }}>
    <option value="system">לפי המכשיר</option>
    <option value="light">בהיר</option>
    <option value="dark">כהה</option>
  </Box>
}

export function LearnerThemeControl() {
  return useContext(PreviewThemeEnabled) ? <ThemeModeSelect /> : null
}
