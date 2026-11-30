'use client'

import { createContext, useContext, type ReactNode } from 'react'
import { AppRouterCacheProvider } from '@mui/material-nextjs/v16-appRouter'
import { createTheme, ThemeProvider, useColorScheme, type ThemeOptions } from '@mui/material/styles'
import Box from '@mui/material/Box'
import CssBaseline from '@mui/material/CssBaseline'
import rtlPlugin from '@mui/stylis-plugin-rtl'
import { prefixer } from 'stylis'

/** MUI's ButtonBase reset (`outline: 0`) beats the global :focus-visible rule; restate the ring on the class MUI adds. */
const focusVisibleRing = {
  '&.Mui-focusVisible': { outline: '3px solid var(--focus)', outlineOffset: '3px' },
} as const

/** Colors and focus for warm paper surfaces sitting on the night frame. */
const paperSurfaceStyles = {
  backgroundColor: 'var(--paper)',
  color: 'var(--ink)',
  backgroundImage: 'none',
  colorScheme: 'light',
  borderColor: 'var(--line-paper)',
  // Inherit paper tokens: text.primary/secondary (and sx that use them) plus the focus ring.
  '--focus': 'var(--focus-on-paper)',
  '--tds-focus-ring': 'var(--focus-on-paper)',
  '--mui-palette-text-primary': 'var(--ink)',
  '--mui-palette-text-secondary': 'var(--ink-muted)',
  '--mui-palette-error-main': 'var(--terra)',
  '--mui-palette-divider': 'var(--line-paper-ui)',
  '& .MuiTypography-colorTextPrimary': { color: 'var(--ink)' },
  '& .MuiTypography-colorTextSecondary': { color: 'var(--ink-muted)' },
  '& .MuiLink-root': { color: 'var(--ink)' },
  '& .MuiIconButton-root': { color: 'var(--ink)' },
  '& .MuiButton-text, & .MuiButton-textPrimary, & .MuiButton-root.MuiButton-text': { color: 'var(--ink)' },
  '& .MuiButton-outlined': { color: 'var(--ink)', borderColor: 'var(--line-paper-ui)' },
  '& .MuiButton-root:not(.MuiButton-contained)': { color: 'var(--ink)' },
  '& .MuiOutlinedInput-root .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--line-paper-ui)' },
  '& .MuiOutlinedInput-root:hover:not(.Mui-disabled) .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--ink-muted)' },
  '& .MuiOutlinedInput-root.Mui-focused .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--focus-on-paper)' },
  '& .MuiOutlinedInput-root.Mui-error .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--terra)' },
} as const

const learnerOptions: ThemeOptions = {
  direction: 'rtl',
  palette: {
    mode: 'dark',
    primary: { main: '#f1b875', dark: '#d49a58', contrastText: '#1a140a' },
    background: { default: '#101b18', paper: '#efe9db' },
    text: { primary: '#f6eddc', secondary: '#b9c7b9' },
    divider: 'rgba(195,218,201,.18)',
    error: { main: '#e08a6a' },
  },
  shape: { borderRadius: 16 },
  typography: {
    fontFamily: 'var(--font-body)',
    h1: { fontFamily: 'var(--font-heading)', fontWeight: 500, lineHeight: 1.15, fontSize: 'var(--fs-h1)' },
    h2: { fontFamily: 'var(--font-heading)', fontWeight: 500, lineHeight: 1.15, fontSize: 'var(--fs-h2)' },
    h3: { fontFamily: 'var(--font-heading)', fontWeight: 500, lineHeight: 1.15, fontSize: 'var(--fs-h3)' },
    h6: { fontFamily: 'var(--font-heading)', fontWeight: 500 },
    body1: { fontSize: 'var(--fs-body)', lineHeight: 1.75 },
    button: { fontWeight: 700, textTransform: 'none', fontFamily: 'var(--font-body)' },
  },
  components: {
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: {
        root: { minHeight: 44, borderRadius: 'var(--r-pill)', ...focusVisibleRing },
        contained: { backgroundColor: 'var(--gold)', color: 'var(--on-gold)', '&:hover': { backgroundColor: 'var(--gold)' } },
        outlined: { borderColor: 'var(--line)', color: 'var(--on-night)' },
      },
    },
    MuiIconButton: { styleOverrides: { root: focusVisibleRing } },
    MuiButtonBase: { styleOverrides: { root: focusVisibleRing } },
    MuiPaper: { styleOverrides: { root: paperSurfaceStyles } },
    MuiCard: { styleOverrides: { root: paperSurfaceStyles } },
    MuiDrawer: { styleOverrides: { paper: paperSurfaceStyles } },
    MuiMenu: { styleOverrides: { paper: paperSurfaceStyles } },
    MuiPopover: { styleOverrides: { paper: paperSurfaceStyles } },
    MuiFormLabel: {
      styleOverrides: {
        root: { color: 'var(--ink)', '&.Mui-focused': { color: 'var(--ink)' }, '&.Mui-error': { color: 'var(--terra)' } },
      },
    },
    MuiFormHelperText: {
      styleOverrides: { root: { color: 'var(--ink-muted)', '&.Mui-error': { color: 'var(--terra)' } } },
    },
    MuiInputLabel: {
      styleOverrides: {
        root: { color: 'var(--ink-muted)', '&.Mui-focused': { color: 'var(--ink)' }, '&.Mui-error': { color: 'var(--terra)' } },
      },
    },
    MuiOutlinedInput: {
      styleOverrides: {
        root: {
          color: 'var(--ink)',
          '& .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--line-paper-ui)' },
          '&:hover:not(.Mui-disabled) .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--ink-muted)' },
          '&.Mui-focused .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--focus-on-paper)' },
          '&.Mui-error .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--terra)' },
          '&.Mui-disabled': { color: 'var(--ink-muted)' },
          '&.Mui-disabled .MuiOutlinedInput-notchedOutline': { borderColor: 'var(--line-paper-ui)' },
        },
      },
    },
    MuiSelect: {
      styleOverrides: { icon: { color: 'var(--ink)' } },
    },
    MuiCssBaseline: {
      styleOverrides: {
        'html, body': {
          backgroundColor: 'var(--night)', color: 'var(--on-night)', fontFamily: 'var(--font-body)',
          '--mui-palette-text-primary': 'var(--on-night)',
          '--mui-palette-text-secondary': 'var(--on-night-muted)',
        },
        ':focus-visible': { outline: '3px solid var(--focus)', outlineOffset: '3px' },
        'a, p, li, h1, h2, h3, pre': { overflowWrap: 'anywhere' },
      },
    },
  },
}
// cssVariables so sx={{ color: 'text.secondary' }} emits var(--mui-palette-text-*), which paper remaps to ink.
const theme = createTheme({ ...learnerOptions, cssVariables: true })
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
  const provider = previewEnabled
    ? <ThemeProvider theme={previewTheme} defaultMode="system" modeStorageKey={themeModeStorageKey} disableTransitionOnChange>
        <PreviewThemeEnabled.Provider value={previewEnabled}><CssBaseline />{children}</PreviewThemeEnabled.Provider>
      </ThemeProvider>
    : <ThemeProvider theme={theme} defaultMode="dark" disableTransitionOnChange>
        <PreviewThemeEnabled.Provider value={previewEnabled}><CssBaseline />{children}</PreviewThemeEnabled.Provider>
      </ThemeProvider>
  return <AppRouterCacheProvider options={cache}>{provider}</AppRouterCacheProvider>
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
    borderRadius: 99, border: '1px solid', borderColor: 'var(--line-paper-ui)',
    bgcolor: 'var(--paper)', color: 'var(--ink)', minWidth: 0, paddingInlineStart: 1.25,
    '[data-dark] &': {
      borderColor: 'var(--on-night-muted)', bgcolor: 'var(--night-2)', color: 'var(--on-night)',
    },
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
        '& option': { bgcolor: 'var(--paper)', color: 'var(--ink)' },
        '[data-dark] & option': { bgcolor: 'var(--night-2)', color: 'var(--on-night)' },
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
