/** Single default-off switch for the Masa participant journey additions. */
export const masaJourneyEnabled = (env:Readonly<Record<string,string|undefined>>=process.env) => env.MASA_JOURNEY_ENABLED === 'true'
export const masaConsentPath = '/courses/masa-banishima/consent'
