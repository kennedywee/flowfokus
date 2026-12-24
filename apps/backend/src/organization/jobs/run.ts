import { Cause, DateTime, Effect } from 'effect'
import type { Directory, DirectoryError } from '../../directory/client.ts'
import { findOrganization } from '../../directory/organizations.ts'
import type { ApiError } from '../../http/errors.ts'
import { type Database, type DatabaseError, transact } from '../db/client.ts'
import type { JobKind, ScheduledJobRow } from '../db/schema.ts'
import { releaseCheckoutHold } from '../domain/checkouts/index.ts'
import { advanceRun, startDaily } from '../domain/automations/index.ts'
import { deleteOldEvents } from '../domain/events/index.ts'
import { runDateAutomations } from '../domain/objects/index.ts'
import { claimJob, enqueueJob, loadDueJobs, recordJobFailure } from './queue.ts'

type Work = Effect.Effect<unknown, ApiError | DatabaseError, Database>
type Prepare = Effect.Effect<Work, ApiError | DirectoryError, Directory>

// WHY: The directory answers later, and a transaction cannot wait. So a job reads the directory first, and returns the work to do in the transaction.
const HANDLERS: Record<JobKind, (job: ScheduledJobRow, now: DateTime.Utc) => Prepare> = {
  release_checkout_hold: (job, now) =>
    Effect.succeed(releaseCheckoutHold(job.organizationId, job.subjectId, DateTime.formatIso(now))),
  run_automations: (job, now) =>
    Effect.gen(function* () {
      const organization = yield* findOrganization(job.organizationId)
      if (!organization) return Effect.void
      const enabled = organization.workosDeletedAt === null
      return runDateAutomations(organization, job.subjectId, { now, enabled })
    }),
  start_automation: (job, now) =>
    Effect.gen(function* () {
      const organization = yield* findOrganization(job.organizationId)
      if (!organization) return Effect.void
      return startDaily(organization, job.subjectId, { now, enabled: organization.workosDeletedAt === null })
    }),
  advance_automation_run: (job, now) =>
    Effect.gen(function* () {
      const organization = yield* findOrganization(job.organizationId)
      if (!organization) return Effect.void
      if (organization.workosDeletedAt === null) return advanceRun(organization, job.subjectId, now)
      const { kind, subjectId } = job
      const runAt = DateTime.formatIso(DateTime.add(now, { days: 1 }))
      return enqueueJob(organization.id, { kind, subjectId, runAt }, DateTime.formatIso(now))
    }),
  delete_old_events: (job, now) => Effect.succeed(deleteOldEvents(job.organizationId, DateTime.formatIso(now))),
}

export const runDueJobs = Effect.fn('Jobs.runDueJobs')(function* () {
  const now = yield* DateTime.now
  for (const job of yield* loadDueJobs(DateTime.formatIso(now))) {
    yield* HANDLERS[job.kind](job, now).pipe(
      Effect.flatMap((work) => transact(Effect.flatMap(claimJob(job), (claimed) => (claimed ? work : Effect.void)))),
      Effect.catchCause((cause) => {
        console.error(`Job ${job.kind} ${job.subjectId} failed.`, Cause.pretty(cause))
        return recordJobFailure(job, Cause.pretty(cause), now)
      }),
    )
  }
})
