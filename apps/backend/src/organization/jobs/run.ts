import { Cause, DateTime, Effect } from 'effect'
import { transact } from '../db/client.ts'
import type { JobKind, ScheduledJobRow } from '../db/schema.ts'
import { releaseCheckoutHold } from '../domain/checkouts/index.ts'
import { loadDueJobs, recordJobFailure, removeJob } from './queue.ts'

type JobEffect = ReturnType<typeof releaseCheckoutHold>

const HANDLERS: Record<JobKind, (job: ScheduledJobRow, nowIso: string) => JobEffect> = {
  release_checkout_hold: (job, nowIso) => releaseCheckoutHold(job.organizationId, job.subjectId, nowIso),
}

export const runDueJobs = Effect.fn('Jobs.runDueJobs')(function* () {
  const now = yield* DateTime.now
  const nowIso = DateTime.formatIso(now)
  for (const job of yield* loadDueJobs(nowIso)) {
    yield* HANDLERS[job.kind](job, nowIso).pipe(
      Effect.andThen(removeJob(job.kind, job.subjectId)),
      transact,
      Effect.catchCause((cause) => {
        console.error(`Job ${job.kind} ${job.subjectId} failed.`, Cause.pretty(cause))
        return recordJobFailure(job, Cause.pretty(cause), now)
      }),
    )
  }
})
