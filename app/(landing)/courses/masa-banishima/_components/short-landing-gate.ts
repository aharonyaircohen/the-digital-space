import {appEnvironment} from '../../../../../staging/environment.ts'

// One runtime flag; production and unknown Render services fail closed.
export function shortLandingEnabled(env: NodeJS.ProcessEnv = process.env) {
  try {
    if (env.MASA_SHORT_LANDING_ENABLED !== 'true') return false
    const mode = appEnvironment(env)
    if (mode === 'production') return false
    if (!env.RENDER) return mode === 'local'
    return mode === 'staging' && env.RENDER === 'true'
      && env.RENDER_SERVICE_ID === 'srv-dc3hk5gu01pc73emb7n0'
      && env.RENDER_EXTERNAL_HOSTNAME === 'course-hub-private-preview.onrender.com'
  } catch {
    return false
  }
}
