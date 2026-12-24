/** No supported reference adapter has been proven by a captured provider fixture.
 * Do not enable from an environment variable or assume arbitrary metadata support.
 * Activation requires a reviewed adapter plus an actual round-trip fixture test.
 */
export const correlationReady = false
export function checkoutProviderUrl(_url: string, _intentId: string): string | null {
  void _url; void _intentId
  return null
}
export function providerReference(_receipt: unknown): {kind:'missing'} | {kind:'ambiguous'} | {kind:'verified'; id:string} {
  void _receipt
  return {kind:'missing'}
}
