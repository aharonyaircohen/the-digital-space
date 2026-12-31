'use client'

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { AppRouterCacheProvider } from '@mui/material-nextjs/v16-appRouter'
import { createTheme, ThemeProvider, useColorScheme, type StorageManager, type ThemeOptions } from '@mui/material/styles'
import Box from '@mui/material/Box'
import ClickAwayListener from '@mui/material/ClickAwayListener'
import IconButton from '@mui/material/IconButton'
import MenuList from '@mui/material/MenuList'
import MenuItem from '@mui/material/MenuItem'
import Paper from '@mui/material/Paper'
import Popper from '@mui/material/Popper'
import Tooltip from '@mui/material/Tooltip'
import ButtonBase from '@mui/material/ButtonBase'
import CssBaseline from '@mui/material/CssBaseline'
import rtlPlugin from '@mui/stylis-plugin-rtl'
import { prefixer } from 'stylis'
import {
  isThemeChoice,
  parseThemeChoice,
  parseThemeCookie,
  resolveEffectiveMode,
  resolveStoredChoice,
  serializeThemeCookie,
  themeCookieName,
  themeStorageKey,
  type ThemeChoice,
} from '../../_theme/persistence'
import { learnerMuiColorSchemes } from '../../learner-mui-tokens'
import { useHydrated } from './use-hydrated'

/** MUI's ButtonBase reset (`outline: 0`) beats the global :focus-visible rule; restate the ring on the class MUI adds. */
const focusVisibleRing = {
  '&.Mui-focusVisible': { outline: '3px solid var(--focus)', outlineOffset: '3px' },
} as const

/** Paper in light mode; remap the same semantic roles to the dark shell. */
const paperSurfaceStyles = {
  backgroundColor: 'var(--paper-2)',
  color: 'var(--ink)',
  backgroundImage: 'var(--card-highlight)',
  colorScheme: 'light',
  borderColor: 'var(--line-paper)',
  '[data-dark] &': {
    '--paper': 'var(--night-2)',
    '--paper-2': 'var(--night-2)',
    '--ink': 'var(--on-night)',
    '--ink-muted': 'var(--on-night-muted)',
    '--line-paper': 'var(--line)',
    '--line-paper-ui': 'var(--on-night-muted)',
    '--focus-on-paper': 'var(--focus-on-shell)',
    '--terra': 'var(--learner-mui-error)',
    '--learner-lesson-badge-fallback': 'var(--night-3)',
    '--learner-lesson-selected-fallback': 'var(--night-3)',
    '--learner-lesson-selected-hover-fallback': 'var(--night)',
    colorScheme: 'dark',
  },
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

const sharedOptions: ThemeOptions = {
  direction: 'rtl',
  shape: { borderRadius: 16 },
  typography: {
    fontFamily: 'var(--font-body)',
    h1: { fontFamily: 'var(--font-heading)', fontWeight: 500, lineHeight: 1.15, fontSize: 'var(--fs-h1)' },
    h2: { fontFamily: 'var(--font-heading)', fontWeight: 500, lineHeight: 1.15, fontSize: 'var(--fs-h2)' },
    h3: { fontFamily: 'var(--font-heading)', fontWeight: 500, lineHeight: 1.15, fontSize: 'var(--fs-h3)' },
    h4: { fontFamily: 'var(--font-heading)', fontSize: 'var(--fs-h3)', fontWeight: 500 },
    h5: { fontFamily: 'var(--font-heading)', fontSize: 'var(--fs-h3)', fontWeight: 500 },
    h6: { fontFamily: 'var(--font-heading)', fontSize: 'var(--fs-h3)', fontWeight: 500 },
    subtitle1: { fontSize: 'var(--fs-control)' },
    subtitle2: { fontSize: 'var(--fs-small)' },
    body2: { fontSize: 'var(--fs-small)' },
    caption: { fontSize: 'var(--fs-caption)' },
    overline: { fontSize: 'var(--fs-caption)' },
    body1: { fontSize: 'var(--fs-body)', lineHeight: 1.75 },
    button: { fontSize: 'var(--fs-control)', fontWeight: 700, textTransform: 'none', fontFamily: 'var(--font-body)' },
  },
}

const components: NonNullable<ThemeOptions['components']> = {
  MuiButton: {
    defaultProps: { disableElevation: true },
    styleOverrides: {
      root: { minHeight: 'var(--target-min)', minWidth: 'var(--target-min)', borderRadius: 'var(--r-pill)', ...focusVisibleRing },
      contained: { backgroundImage: 'var(--cta-gradient)', backgroundColor: 'var(--gold)', color: 'var(--on-gold)', '&:hover': { backgroundColor: 'var(--gold)' } },
      outlined: { borderColor: 'var(--line)', color: 'var(--on-night)' },
    },
  },
  MuiIconButton: { styleOverrides: { root: { minWidth: 'var(--target-min)', minHeight: 'var(--target-min)', ...focusVisibleRing } } },
  MuiLink: { styleOverrides: { root: { display: 'inline-flex', alignItems: 'center', minWidth: 'var(--target-min)', minHeight: 'var(--target-min)' } } },
  MuiButtonBase: { styleOverrides: { root: focusVisibleRing } },
  MuiPaper: { styleOverrides: { root: {...paperSurfaceStyles, borderRadius: 'var(--r-md)', '&:not(.MuiPaper-outlined)': {boxShadow: 'var(--sh-card)'}} } },
  MuiTooltip: {
    styleOverrides: {
      tooltip: {
        fontSize: 'var(--fs-caption)', borderRadius: 'var(--r-sm)',
        '[data-dark] &': {
          backgroundColor: 'var(--night-2)', color: 'var(--on-night)',
          // Grow sets an inline fade: intermediate opacity fails text contrast.
          transition: 'none !important',
        },
      },
    },
  },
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
      // The night frame and the light shell share these tokens; tokens.css remaps
      // --night/--on-night under [data-light]. No scheme-specific body colors.
      'html, body': {
        backgroundColor: 'var(--night)',
        color: 'var(--on-night)',
        fontFamily: 'var(--font-body)',
        '--mui-palette-text-primary': 'var(--on-night)',
        '--mui-palette-text-secondary': 'var(--on-night-muted)',
      },
      ':focus-visible': { outline: '3px solid var(--focus)', outlineOffset: '3px' },
      'a, p, li, h1, h2, h3, pre': { overflowWrap: 'anywhere' },
    },
  },
}

// cssVariables so sx={{ color: 'text.secondary' }} emits var(--mui-palette-text-*), which paper remaps to ink.
// The data selector is the same one used by the round-1 pre-paint script and the layout's color-scheme script.
const theme = createTheme({
  ...sharedOptions,
  components,
  cssVariables: { colorSchemeSelector: 'data' },
  colorSchemes: learnerMuiColorSchemes,
})

// Literal kept for existing call sites; `satisfies` guards it against the round-1 key.
export const themeModeStorageKey = 'tdspace-preview-theme' satisfies typeof themeStorageKey

function browserWindow(): Window | null {
  try {
    return typeof window === 'undefined' ? null : window
  } catch {
    return null
  }
}

function modeWindow(win?: Window | null): Window | null {
  return win ?? browserWindow()
}

function httpsPage(win?: Window | null): boolean {
  try {
    return modeWindow(win)?.location?.protocol === 'https:'
  } catch {
    return false
  }
}

function cookieHeader(doc?: Document | null): string | null {
  try {
    const target = doc ?? (typeof document === 'undefined' ? null : document)
    return target && typeof target.cookie === 'string' ? target.cookie : null
  } catch {
    return null
  }
}

function legacyValue(win?: Window | null): string | null {
  try {
    const target = modeWindow(win)
    return target?.localStorage ? target.localStorage.getItem(themeModeStorageKey) : null
  } catch {
    return null
  }
}

/**
 * Cookie is authoritative; only a missing/invalid cookie falls back to the
 * legacy MUI key. Like the round-1 pre-paint script, a resolved choice is
 * mirrored into whichever store was stale so subsequent reads agree.
 * Compare the RAW stored value against the canonical choice so quoted/encoded
 * legacy values are tolerated but rewritten as canonical raw tokens.
 */
function storedChoice(win?: Window | null): ThemeChoice | null {
  const target = modeWindow(win)
  if (!target) return null
  const header = cookieHeader(target.document)
  const legacy = legacyValue(target)
  const choice = resolveStoredChoice(header, legacy).choice
  if (choice) {
    if (parseThemeCookie(header) !== choice) writeModeCookie(choice, target)
    if (legacy !== choice) writeModeStorage(choice, target)
  }
  return choice
}

function writeModeCookie(choice: ThemeChoice | null, win?: Window | null): void {
  try {
    const doc = win?.document ?? (typeof document === 'undefined' ? null : document)
    if (!doc) return
    doc.cookie = choice
      ? serializeThemeCookie(choice, httpsPage(win))
      : `${themeCookieName}=; Path=/; Max-Age=0; SameSite=Lax${httpsPage(win) ? '; Secure' : ''}`
  } catch {
    // Cookie store unavailable: the localStorage copy still keeps the choice.
  }
}

function writeModeStorage(choice: ThemeChoice | null, win?: Window | null): void {
  try {
    const target = modeWindow(win)
    if (!target?.localStorage) return
    if (choice) target.localStorage.setItem(themeModeStorageKey, choice)
    else target.localStorage.removeItem(themeModeStorageKey)
  } catch {
    // Storage unavailable: the cookie still keeps the choice.
  }
}

/** Persist a canonical raw token in both stores; never write MUI's color-scheme keys. */
function persistChoice(choice: ThemeChoice | null, win?: Window | null): void {
  writeModeCookie(choice, win)
  writeModeStorage(choice, win)
}

/**
 * MUI's `storageManager` is a factory called with `{ key, storageWindow }`; its
 * mode storage `get`/`set`/`subscribe` use raw `dark`/`light`/`system` tokens
 * (never JSON-quoted). Only the mode key is bridged to the round-1 cookie and
 * localStorage contract. Other keys (MUI's color-scheme keys included) get
 * their default back verbatim and are never written to either store.
 */
const themeStorageManager: StorageManager = ({ key, storageWindow }) => {
  if (key !== themeModeStorageKey) {
    return {
      get: defaultValue => defaultValue,
      set: () => {},
      subscribe: () => () => {},
    }
  }

  return {
    get(defaultValue) {
      return storedChoice(storageWindow) ?? defaultValue
    },
    set(value) {
      if (value === null || value === '') {
        persistChoice(null, storageWindow)
        return
      }
      const choice = parseThemeChoice(value)
      if (choice) persistChoice(choice, storageWindow)
    },
    subscribe(handler) {
      const target = modeWindow(storageWindow)
      if (!target?.addEventListener) return () => {}
      const listener = (event: StorageEvent) => {
        if (event.key !== themeModeStorageKey) return
        const choice = parseThemeChoice(event.newValue)
        // The other tab already changed localStorage; only mirror the raw
        // token into the cookie and notify MUI. Writing localStorage here
        // would echo the event back to the other tab forever.
        writeModeCookie(choice, target)
        handler(choice)
      }
      target.addEventListener('storage', listener)
      return () => target.removeEventListener('storage', listener)
    },
  }
}

const cache = { key: 'mui-rtl', stylisPlugins: [prefixer, rtlPlugin] }

/**
 * MUI toggles the data-* attribute but not the inline style.colorScheme that the
 * pre-paint script sets. Keep the native color-scheme in sync with the actual
 * resolved MUI mode so browser UI (controls/scrollbars) matches the page.
 */
function NativeColorSchemeSync() {
  const { mode, systemMode } = useColorScheme()
  useEffect(() => {
    if (typeof document === 'undefined') return
    // MUI's first hydration pass can expose mode=undefined before it resolves the
    // stored choice. Never overwrite the pre-paint color-scheme in that window;
    // keep the pre-paint/native style intact until a real ThemeChoice is known.
    if (!isThemeChoice(mode)) return
    const prefersDark = systemMode === 'dark'
      || (systemMode == null && typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches === true)
    document.documentElement.style.colorScheme = resolveEffectiveMode(mode, prefersDark)
  }, [mode, systemMode])
  return null
}

export function LearnerTheme({ children }: { children: ReactNode; previewEnabled?: boolean }) {
  return <AppRouterCacheProvider options={cache}>
    <ThemeProvider
      theme={theme}
      defaultMode="system"
      modeStorageKey={themeModeStorageKey}
      storageManager={themeStorageManager}
      disableTransitionOnChange>
      <NativeColorSchemeSync />
      <CssBaseline />
      {children}
    </ThemeProvider>
  </AppRouterCacheProvider>
}

const modeChoices = [
  { value: 'system', label: 'לפי המכשיר' },
  { value: 'light', label: 'בהיר' },
  { value: 'dark', label: 'כהה' },
] as const

type ModeChoice = (typeof modeChoices)[number]['value']

function ColorModeIcon({ mode }: { mode: ModeChoice }) {
  return <svg aria-hidden="true" focusable="false" width="17" height="17" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    {mode === 'light'
      ? <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5" /></>
      : mode === 'dark'
        ? <path d="M20.5 15A8.9 8.9 0 0 1 9 3.5 9 9 0 1 0 20.5 15Z" />
        : <><rect x="3" y="4.5" width="18" height="12.5" rx="2" /><path d="M12 17v3m-4 0h8" /></>}
  </svg>
}

/**
 * A roving-tabindex radio group. ArrowRight/ArrowUp move toward the start of
 * the visual RTL row; ArrowLeft/ArrowDown move toward its end. Icon-only
 * buttons keep 44px targets; the Hebrew label and selected state are announced
 * through the accessible name and aria-checked.
 */
export function ThemeModeSelect({ testIdPrefix = '' }: { testIdPrefix?: string } = {}) {
  const { mode, setMode } = useColorScheme()
  const hydrated = useHydrated()
  const value: ModeChoice = hydrated && isThemeChoice(mode) ? mode : 'system'
  const selectedIndex = Math.max(0, modeChoices.findIndex(choice => choice.value === value))
  const buttons = useRef<Array<HTMLButtonElement | null>>([])
  const name = (choice: ModeChoice) => `${testIdPrefix ? `${testIdPrefix}-` : ''}theme-mode-${choice}`

  function select(index: number) {
    const next = modeChoices[index]
    if (!next) return
    buttons.current[index]?.focus()
    // MUI ignores setMode when the mode is unchanged (e.g. explicitly choosing
    // system from the implicit default), so persist the user's choice in both
    // stores ourselves; MUI's set may repeat the write for a changed mode.
    persistChoice(next.value)
    setMode(next.value)
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const active = event.currentTarget.ownerDocument.activeElement
    const focused = buttons.current.findIndex(button => button && button === active)
    // Start from the actually focused radio so direct focus of any choice works;
    // fall back to the selected radio for keys sent to the group itself.
    const current = focused >= 0 ? focused : selectedIndex
    let next = current
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowUp':
        next = (current - 1 + modeChoices.length) % modeChoices.length
        break
      case 'ArrowLeft':
      case 'ArrowDown':
        next = (current + 1) % modeChoices.length
        break
      case 'Home':
        next = 0
        break
      case 'End':
        next = modeChoices.length - 1
        break
      default:
        return
    }
    event.preventDefault()
    select(next)
  }

  return <Box
    role="radiogroup"
    aria-label="ערכת צבעים"
    onKeyDown={onKeyDown}
    sx={{
      display: 'inline-flex', alignItems: 'center', flexShrink: 0, minWidth: 0,
      maxWidth: { xs: '168px', sm: 'none' }, gap: { xs: '4px', sm: '2px' }, p: '4px',
      borderRadius: 'var(--r-pill)', border: '1px solid', borderColor: 'var(--line-paper-ui)',
      bgcolor: 'var(--paper)', color: 'var(--ink)',
      // Ring tokens are local to this control's surface, even when it sits on paper.
      '--focus': 'var(--focus-on-paper)',
      '--tds-focus-ring': 'var(--focus-on-paper)',
      '[data-dark] &': {
        borderColor: 'var(--on-night-muted)', bgcolor: 'var(--night-2)', color: 'var(--on-night)',
        '--focus': 'var(--gold)',
        '--tds-focus-ring': 'var(--gold)',
      },
      '& [role="radio"][aria-checked="true"]': {
        bgcolor: 'var(--link-accent-paper)', color: 'var(--on-link-accent)',
      },
      '[data-dark] & [role="radio"][aria-checked="true"]': {
        bgcolor: 'var(--gold)', color: 'var(--on-gold)',
      },
      '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
      transition: 'background-color var(--t-fast) var(--ease), color var(--t-fast) var(--ease)',
    }}>
    {modeChoices.map((choice, index) => {
      const selected = choice.value === value
      return <ButtonBase
        key={choice.value}
        ref={element => { buttons.current[index] = element }}
        type="button"
        role="radio"
        value={choice.value}
        data-theme-mode={choice.value}
        aria-checked={selected}
        aria-label={`${choice.label}${selected ? ', נבחר' : ', לא נבחר'}`}
        title={choice.label}
        data-testid={name(choice.value)}
        disabled={!hydrated}
        tabIndex={index === selectedIndex ? 0 : -1}
        onClick={() => select(index)}
        sx={{
          minWidth: 44, minHeight: 44, flexShrink: 0, px: { xs: 0.5, sm: 1 }, gap: 0.5,
          borderRadius: 'var(--r-pill)', font: 'inherit', fontSize: 'var(--fs-small)',
          color: 'inherit', whiteSpace: 'nowrap',
          '&.Mui-disabled': { color: 'inherit' },
          ...focusVisibleRing,
        }}>
        <ColorModeIcon mode={choice.value} />
      </ButtonBase>
    })}
  </Box>
}

export function LearnerThemeControl({ testIdPrefix }: { testIdPrefix?: string } = {}) {
  const {mode, setMode} = useColorScheme()
  const hydrated = useHydrated()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const value = hydrated && isThemeChoice(mode) ? mode : 'system'
  function close(restoreFocus = false) {
    setAnchor(null)
    if (restoreFocus) trigger.current?.focus()
  }
  return <ClickAwayListener onClickAway={() => close()}>
    <Box sx={{display: 'inline-flex'}}>
      <Tooltip title="ערכת צבעים"><IconButton ref={trigger} aria-label="ערכת צבעים" aria-haspopup="menu" aria-expanded={Boolean(anchor)} aria-controls={anchor ? 'site-theme-menu' : undefined}
        disabled={!hydrated} onClick={event => setAnchor(anchor ? null : event.currentTarget)} sx={{width: 44, height: 44, color: 'inherit'}}>
        <ColorModeIcon mode={value}/>
      </IconButton></Tooltip>
      <Popper open={Boolean(anchor)} anchorEl={anchor} placement="bottom-start" sx={{zIndex: 1400}}>
        <Paper elevation={4}><MenuList id="site-theme-menu" aria-label="ערכת צבעים" autoFocusItem onKeyDown={event => {
          if (event.key === 'Escape' || event.key === 'Tab') {event.preventDefault(); close(true)}
        }}>
          {modeChoices.map(choice => <MenuItem key={choice.value} role="menuitemradio" aria-checked={value === choice.value}
            data-theme-mode={choice.value} data-testid={`${testIdPrefix ? testIdPrefix + '-' : ''}theme-mode-${choice.value}`}
            onClick={() => {persistChoice(choice.value); setMode(choice.value); close(true)}} sx={{gap: 1, minHeight: 44}}>
            <ColorModeIcon mode={choice.value}/>{choice.label}
          </MenuItem>)}
        </MenuList></Paper>
      </Popper>
    </Box>
  </ClickAwayListener>
}
