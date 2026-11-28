export type JobStep = 'config' | 'dump' | 'upload' | 'prune' | 'download' | 'restore' | 'work' | 'cleanup'
export type JobCode = 'CONFIG_INVALID' | 'CONFIG_MISSING' | 'RESTORE_SOURCE_MATCH' | 'RESTORE_SOURCE_UNVERIFIED' | 'PG_VERSION_MISMATCH' | 'STEP_FAILED'

export class JobError extends Error {
  readonly code: JobCode
  readonly step: JobStep
  constructor(code: JobCode, step: JobStep, cause?: unknown) {
    super(code, {cause})
    this.code = code
    this.step = step
  }
}

export async function jobStep<T>(step: JobStep, work: () => T | Promise<T>): Promise<T> {
  try { return await work() }
  catch (error) {
    if (error instanceof JobError) throw error
    throw new JobError(step === 'config' ? 'CONFIG_INVALID' : 'STEP_FAILED', step, error)
  }
}
