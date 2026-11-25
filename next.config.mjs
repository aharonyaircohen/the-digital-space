import { withPayload } from '@payloadcms/next/withPayload'

export default withPayload({
  reactStrictMode: true,
  agentRules: false,
  distDir: process.env.PAYLOAD_PROOF_DIST || '.next',
})
