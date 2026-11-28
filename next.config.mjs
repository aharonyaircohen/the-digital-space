import { withPayload } from '@payloadcms/next/withPayload'

import { appEnvironment, proofDistDir, readAppConfig } from './staging/environment.ts'

if (appEnvironment() === 'production' || process.env.NODE_ENV === 'production') readAppConfig()

export default withPayload({
  reactStrictMode: true,
  agentRules: false,
  distDir: proofDistDir(),
})
