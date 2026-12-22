export const studentEndpoint = '/admin/api/students'

export async function studentRequest<T>(params?: URLSearchParams, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(studentEndpoint + (params ? '?' + params : ''), {
    cache: 'no-store', signal,
    ...(body === undefined ? {} : {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body),
    }),
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result?.errors?.[0]?.message ?? 'Could not complete the action.')
  return result
}

export type Choice = {id: number; label: string}
