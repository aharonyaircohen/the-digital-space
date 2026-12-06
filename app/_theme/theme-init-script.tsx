import { themePrePaintScript } from './persistence.ts'

/**
 * Synchronous, pre-paint theme bootstrap for a document <head>.
 * Safe in any React layout (and the script string is reusable in raw HTML):
 * it uses only the static exported script, never server headers, env vars or
 * learner data. Extra copies on the same page share one OS-change listener.
 */
export function ThemeInitScript() {
  return <script dangerouslySetInnerHTML={{ __html: themePrePaintScript }} />
}
