export function opsLog(event: string, requestId: string, status?: number) {
  const record = JSON.stringify({time: new Date().toISOString(), event, requestId, ...(status === undefined ? {} : {status})})
  if (status && status >= 500) console.error(record)
  else console.log(record)
}

export function requestId(headers: Headers) {
  const value = headers.get('x-request-id')
  return value && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value) ? value : crypto.randomUUID()
}
