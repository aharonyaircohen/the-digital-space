import { defineConfig, globalIgnores } from 'eslint/config'
import next from 'eslint-config-next/core-web-vitals'
import nextTypeScript from 'eslint-config-next/typescript'
import accessibility from 'eslint-plugin-jsx-a11y'

export default defineConfig([
  ...next,
  ...nextTypeScript,
  {
    files: ['**/*.{jsx,tsx}'],
    rules: accessibility.flatConfigs.recommended.rules,
  },
  // Generated output and the standalone VPS Playwright QA runner.
  globalIgnores(['.next-proof-t110*/**', '.next-proof-t102/**', '.next-proof/**', '.next-proof-waitlist-*/**', '.next-proof-admin-reconcile*/**', 'payload-types.ts', 'app/(payload)/admin/importMap.js', 'ops/qa/**']),
])
