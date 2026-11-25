import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose'

export function createGoogleVerifier(keys: JWTVerifyGetKey) {
  return async (credential: string, audience: string) => (await jwtVerify(credential, keys, {
    algorithms: ['RS256'], issuer: ['https://accounts.google.com', 'accounts.google.com'],
    audience, requiredClaims: ['iss', 'aud', 'exp', 'iat', 'sub', 'nonce'],
    maxTokenAge: '5 minutes', clockTolerance: 15,
  })).payload
}
const jwks = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'), {timeoutDuration: 5000})
export const verifyGoogleCredential = createGoogleVerifier(jwks)
