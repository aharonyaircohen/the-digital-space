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

function ColorModeIcon({ mode }: {mode: 'system' | 'light' | 'dark'}) {
  return <svg aria-hidden="true" focusable="false" width="17" height="17" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    {mode === 'light'
      ? <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5" /></>
      : mode === 'dark'
        ? <path d="M20.5 15A8.9 8.9 0 0 1 9 3.5 9 9 0 1 0 20.5 15Z" />
        : <><rect x="3" y="4.5" width="18" height="12.5" rx="2" /><path d="M12 17v3m-4 0h8" /></>}
  </svg>
}

function ThemeModeSelect() {
  const { mode, setMode } = useColorScheme()
  const value = mode ?? 'system'
  return <Box sx={{
    display: 'inline-grid', gridTemplateColumns: 'auto minmax(0, 1fr)', alignItems: 'center',
    borderRadius: 99, border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper',
    color: 'text.primary', minWidth: 0, paddingInlineStart: 1.25,
    '&:has(select:focus-visible)': {
      outline: '3px solid var(--tds-focus-ring, #936513)', outlineOffset: '2px',
    },
  }}>
    <ColorModeIcon mode={value} />
    <Box component="select" aria-label="ערכת צבעים" disabled={mode === undefined} value={value}
      onChange={event => {
        const choice = event.target.value
        if (choice === 'system' || choice === 'light' || choice === 'dark') setMode(choice)
      }}
      sx={{
        minHeight: 44, minWidth: 0, font: 'inherit', fontSize: '0.875rem',
        paddingInline: '0.5rem 0.65rem', color: 'inherit', bgcolor: 'transparent',
        border: 0, borderRadius: 99,
        '&:focus-visible': { outline: 'none' },
        '& option': { bgcolor: 'background.paper', color: 'text.primary' },
      }}>
      <option value="system">לפי המכשיר</option>
      <option value="light">בהיר</option>
      <option value="dark">כהה</option>
    </Box>
  </Box>
}

export function LearnerThemeControl() {
  return useContext(PreviewThemeEnabled) ? <ThemeModeSelect /> : null
}
