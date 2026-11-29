export async function readWebhookBody(request: Partial<Pick<Request, 'body'>>) {
  const reader = request.body?.getReader()
  const chunks: Uint8Array[] = []
  let remaining = 64 * 1024
  if (reader) {
    for (;;) {
      const {done, value} = await reader.read()
      if (done) break
      if (value.byteLength > remaining) {
        chunks.push(value.subarray(0, remaining))
        await reader.cancel()
        return {body:Buffer.concat(chunks), oversized:true}
      }
      remaining -= value.byteLength
      chunks.push(value)
    }
  }
  return {body:Buffer.concat(chunks), oversized:false}
}
