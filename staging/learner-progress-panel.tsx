import config from '@payload-config'
import { headers } from 'next/headers'
import { getPayload } from 'payload'
import { changeNativeProgress, readNativeProgressSnapshot, requireProgressQaDatabase } from './learner-progress-native'
import { ProgressControls, type ProgressActionState } from './learner-progress-controls'

function enabled() {
  try { requireProgressQaDatabase(); return true } catch { return false }
}

export async function ProgressPilotPanel({ courseId, lessons }: {
  courseId: number; lessons: { id: number; title: string }[]
}) {
  if (!enabled()) return null
  const payload = await getPayload({config})
  const snapshot = await readNativeProgressSnapshot(payload, new Headers(await headers()), courseId)
  if (!snapshot) return null
  const { enrollmentId, progress } = snapshot

  async function submit(_previous: ProgressActionState, body: FormData): Promise<ProgressActionState> {
    'use server'
    if (!enabled()) return {notice:'unavailable',progress:null}
    // The actor and grant never come from the form or previous client state.
    const commands = body.getAll('change')
    const value = commands.length === 1 && commands[0]
    const match = typeof value === 'string' && /^(mark|unmark):([1-9][0-9]{0,9})$/.exec(value)
    if (!match) return {notice:'invalid',progress:null}
    try {
      const currentPayload = await getPayload({config})
      const requestHeaders = new Headers(await headers())
      const result = await changeNativeProgress(currentPayload, requestHeaders, {
        courseId, lessonId:Number(match[2]), command:match[1],
      }, enrollmentId)
      if (result === 'unavailable') return {notice:'unavailable',progress:null}
      const updated = await readNativeProgressSnapshot(currentPayload,requestHeaders,courseId)
      return updated?.enrollmentId === enrollmentId ? {notice:result,progress:updated.progress} : {notice:'unavailable',progress:null}
    } catch {
      // The mutation may have committed before reading the result. Don't claim a failed write.
      return {notice:'retry',progress:null}
    }
  }

  return <ProgressControls action={submit} initial={progress} lessons={lessons.map(({id,title})=>({id,title}))} courseId={courseId} />
}
