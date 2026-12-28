import {appEnvironment} from '../../../../../staging/environment'

// Called during rendering; unknown environment configuration must stay hidden.
export function silenceLevelsEnabled() {
  try {
    return appEnvironment() === 'staging'
      && process.env.RENDER === 'true'
      && process.env.RENDER_SERVICE_ID === 'srv-dc3hk5gu01pc73emb7n0'
      && process.env.RENDER_EXTERNAL_HOSTNAME === 'course-hub-private-preview.onrender.com'
  } catch {
    return false
  }
}
