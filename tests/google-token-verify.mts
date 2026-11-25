import assert from 'node:assert/strict'
import {test} from 'node:test'
import { generateKeyPair, SignJWT } from 'jose'
import { createGoogleVerifier } from '../auth/google-verify'

test('signed fixture verifies only for expected key, issuer, audience and time', async () => {
  const one = await generateKeyPair('RS256')
  const wrong = await generateKeyPair('RS256')
  const verify = createGoogleVerifier(async () => one.publicKey)
  const sign = (aud = 'fixture-aud', iss = 'https://accounts.google.com', key = one.privateKey, expiration: string | number = '1 minute') =>
    new SignJWT({nonce: 'fixture-nonce'}).setProtectedHeader({alg: 'RS256'}).setSubject('fixture').setIssuedAt().setIssuer(iss).setAudience(aud).setExpirationTime(expiration).sign(key)
  assert.equal((await verify(await sign(), 'fixture-aud')).sub, 'fixture')
  for (const token of [
    await sign('another-audience'),
    await sign('fixture-aud', 'https://other.example.invalid'),
    await sign('fixture-aud', 'https://accounts.google.com', wrong.privateKey),
    await sign('fixture-aud', 'https://accounts.google.com', one.privateKey, 1000),
  ]) await assert.rejects(verify(token, 'fixture-aud'))
})
