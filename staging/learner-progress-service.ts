import { changeProgress, readProgress, type Completion } from '../collections/learner-progress'

type Actor = Readonly<{ userId: number; role: 'learner' | 'admin' }>
type Lesson = Readonly<{ id: number; courseId: number; position: number; available: boolean }>
type Enrollment = Readonly<{ id: number; userId: number; courseId: number; active: boolean }>
type Context = Readonly<{ enrollment: Enrollment; lessons: readonly Lesson[]; completions: readonly Completion[] }>
type WriteResult = { ok: false } | { ok: true; progress: NonNullable<ReturnType<typeof readProgress>> }

export interface ProgressTransaction {
  /** Resolve current published course, grant and available lessons for this session actor. */
  resolve(userId: number, courseId: number): Promise<Context | null>
  /** Atomic and idempotent by enrollment+lesson. Verify ownership stamp if an existing row conflicts. */
  mark(row: Completion): Promise<'marked' | 'conflict'>
  /** Delete only the same ownership stamp; absent is idempotent, mismatched is conflict. */
  unmark(row: Completion): Promise<'unmarked' | 'conflict'>
}
export interface ProgressStorage {
  /** Coordinate with grant revocation/publication changes and serialize concurrent writes. */
  transaction<T>(run: (tx: ProgressTransaction) => Promise<T>): Promise<T>
}

const isId = (id: unknown): id is number => typeof id === 'number' && Number.isSafeInteger(id) && id > 0
const isLearner = (actor: Actor | null): actor is Actor => actor?.role === 'learner' && isId(actor.userId)

async function scopedContext(tx: ProgressTransaction, actor: Actor, courseId: number) {
  const context = await tx.resolve(actor.userId, courseId)
  if (!context || context.enrollment.active !== true || context.enrollment.userId !== actor.userId ||
      context.enrollment.courseId !== courseId || !isId(context.enrollment.id)) return null
  return context
}

/** The actor is exclusively derived from the trusted session, never incoming JSON. */
export async function readLearnerProgress(store: ProgressStorage, actor: Actor | null, courseId: unknown) {
  if (!isLearner(actor) || !isId(courseId)) return null
  return store.transaction(async tx => {
    const context = await scopedContext(tx, actor, courseId)
    return context && readProgress(context.enrollment, context.lessons, context.completions)
  })
}

export async function writeLearnerProgress(store: ProgressStorage, actor: Actor | null,
  {courseId, lessonId, command}: Readonly<{courseId: unknown; lessonId: unknown; command: unknown}>,
): Promise<WriteResult> {
  if (!isLearner(actor) || !isId(courseId) || !isId(lessonId) || (command !== 'mark' && command !== 'unmark')) return {ok:false}
  return store.transaction<WriteResult>(async tx => {
    const context = await scopedContext(tx, actor, courseId)
    if (!context) return {ok:false}
    const {enrollment, lessons, completions} = context
    const next = changeProgress(enrollment, lessons, completions, lessonId, command)
    const progress = next && readProgress(enrollment, lessons, next)
    if (!progress) return {ok:false}
    const row = {enrollmentId: enrollment.id, userId: actor.userId, courseId, lessonId}
    if (command === 'mark') {
      if (await tx.mark(row) !== 'marked') return {ok:false}
    } else {
      if (await tx.unmark(row) !== 'unmarked') return {ok:false}
    }
    return {ok:true,progress}
  })
}
