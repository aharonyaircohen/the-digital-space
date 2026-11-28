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
  // Generated output, including isolated Next proof builds and Payload's generated files.
  globalIgnores(['.next-proof/**', 'payload-types.ts', 'app/(payload)/admin/importMap.js']),
])
