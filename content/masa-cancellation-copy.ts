import directCopy from './masa-direct-approved-copy.json' with {type:'json'}

export const masaCancellationPolicy = directCopy.refundLine
export const bindMasaCancellationPolicy = (text:string) => text.replaceAll('{{cancellationPolicy}}', masaCancellationPolicy)
