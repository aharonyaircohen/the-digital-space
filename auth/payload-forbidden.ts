/** Payload can cross the Next server/external-module boundary with a second
 * constructor. Match its complete public permission-error contract, never a
 * generic HTTP status or an infrastructure failure. */
export function isPayloadForbidden(error:unknown) {
 if(!(error instanceof Error))return false
 const e=error as Error&{status?:unknown;isPublic?:unknown;isOperational?:unknown;data?:unknown}
 return e.name==='Forbidden'&&e.status===403&&e.isPublic===true&&e.isOperational===true&&e.data===null
}
