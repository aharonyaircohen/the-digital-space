export const googleAdminCookie = '__Secure-tds-google-admin'
export const googleAdminAttemptCookie = '__Secure-tds-google-admin-attempt'
const host = 'tdspace.onrender.com'
export const googleAdminStrategyName = 'google-owner-admin-session'
export type GoogleAdminConfig = {origin: string; clientID: string; issuer: string; subject: string; principalID: number; generation: string}

export function googleAdminPilot(): GoogleAdminConfig | null {
  if (process.env.GOOGLE_ADMIN_PILOT !== '1' || process.env.RENDER !== 'true' ||
      process.env.PAYLOAD_RENDER_STAGING !== '1' || process.env.RENDER_EXTERNAL_HOSTNAME !== host ||
      process.env.RENDER_SERVICE_ID !== 'srv-dc3itaq9lscs73b26tl0') return null
  const {GOOGLE_CLIENT_ID: clientID, GOOGLE_ADMIN_OWNER_SUB: subject,
    GOOGLE_ADMIN_OWNER_ISSUER: issuer, GOOGLE_ADMIN_PRINCIPAL_ID: id,
    GOOGLE_ADMIN_SESSION_GENERATION: generation} = process.env
  if (!clientID || !/^[0-9]+-[a-zA-Z0-9-]+\.apps\.googleusercontent\.com$/.test(clientID) ||
      !subject || !/^[A-Za-z0-9_-]{1,255}$/.test(subject) || issuer !== 'https://accounts.google.com' ||
      !id || !/^[1-9]\d{0,9}$/.test(id) || Number(id) > 2147483647 ||
      !generation || !/^[A-Za-z0-9_-]{16,64}$/.test(generation)) return null
  return {origin: 'https://' + host, clientID, issuer, subject, principalID: Number(id), generation}
}

export function isBoundOwner(claims: {iss?: unknown; sub?: unknown; aud?: unknown}, settings: GoogleAdminConfig) {
  return claims.iss === settings.issuer && claims.sub === settings.subject && claims.aud === settings.clientID
}

export function stripGoogleAdminCookies(headers: Headers) {
  const copy = new Headers(headers)
  const pairs = (copy.get('cookie') || '').split(';').map(pair => pair.trim()).filter(Boolean)
  const retained = pairs.filter(pair => !pair.startsWith(googleAdminCookie + '=') && !pair.startsWith(googleAdminAttemptCookie + '='))
  if (retained.length) copy.set('cookie', retained.join('; '))
  else copy.delete('cookie')
  return copy
}
