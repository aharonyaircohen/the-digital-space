import {isDeepStrictEqual} from 'node:util'
import {scaleRange, type Answer, type Question} from './domain.ts'

type SnapshotQuestion = Question & {questionId?: string}
const identity = (value: string | undefined) => value?.trim() || null
function compatible(left: Question, right: Question) {
  if (left.kind !== right.kind) return false
  if (left.kind !== 'scale' || right.kind !== 'scale') return true
  const a = scaleRange(left), b = scaleRange(right)
  return a.min === b.min && a.max === b.max
}

/** Read-only projection. Missing snapshots never imply positional identity. */
export function alignSnapshotAnswers(current: SnapshotQuestion[], snapshot: SnapshotQuestion[] | null, answers: Answer[] | null): Answer[] | null {
  if (answers === null) return null
  if (isDeepStrictEqual(current, snapshot)) return answers
  const stored = snapshot ?? []
  const used = new Set<number>()
  const matches = new Map<number, number>()
  // Reserve stronger identities globally before attempting historical fallbacks.
  for (const field of ['key', 'questionId', 'label'] as const) {
    current.forEach((question, index) => {
      if (matches.has(index)) return
      const value = identity(question[field])
      if (!value) return
      // Keys need not be unique in valid authored schemas. Leave ambiguous
      // identities for the next pass, where questionId can disambiguate them.
      if (current.filter(candidate => identity(candidate[field]) === value && compatible(question, candidate)).length !== 1) return
      const candidates = stored.flatMap((candidate, source) => {
        if (used.has(source) || !compatible(question, candidate) || identity(candidate[field]) !== value) return []
        // Conflicting stable identities must never fall back to a reused label.
        for (const stronger of field === 'label' ? ['key', 'questionId'] as const : field === 'questionId' ? ['key'] as const : []) {
          if (identity(question[stronger]) && identity(candidate[stronger]) && identity(question[stronger]) !== identity(candidate[stronger])) return []
        }
        return [source]
      })
      if (candidates.length === 1) {matches.set(index, candidates[0]); used.add(candidates[0])}
    })
  }
  return current.map((_, index) => {
    const source = matches.get(index)
    return source === undefined ? null : answers[source] ?? null
  })
}
