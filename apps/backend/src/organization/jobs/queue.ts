import { and, asc, eq, isNotNull, isNull, lte } from 'drizzle-orm'
import { DateTime, Effect } from 'effect'
import { Database } from '../db/client.ts'
import { type JobKind, type ScheduledJobRow, scheduledJobs } from '../db/schema.ts'

const MAX_ATTEMPTS = 8
const DUE_LIMIT = 50

interface NewJob {
  kind: JobKind
  subjectId: string
  runAt: string
}

export const enqueueJob = Effect.fn('Jobs.enqueueJob')(function* (
  organizationId: string,
  job: NewJob,
  nowIso: string,
) {
  const database = yield* Database
  yield* database.query((db) =>
    db
      .insert(scheduledJobs)
      .values({ id: crypto.randomUUID(), organizationId, ...job, createdAt: nowIso, updatedAt: nowIso })
      .onConflictDoUpdate({
        target: [scheduledJobs.kind, scheduledJobs.subjectId],
        set: { runAt: job.runAt, attempts: 0, lastError: null, failedAt: null, updatedAt: nowIso },
      }),
  )
})

// WHY: A waiting job keeps its time. Only a job that gave up starts again.
export const ensureJob = Effect.fn('Jobs.ensureJob')(function* (organizationId: string, job: NewJob, nowIso: string) {
  const database = yield* Database
  yield* database.query((db) =>
    db
      .insert(scheduledJobs)
      .values({ id: crypto.randomUUID(), organizationId, ...job, createdAt: nowIso, updatedAt: nowIso })
      .onConflictDoUpdate({
        target: [scheduledJobs.kind, scheduledJobs.subjectId],
        set: { runAt: nowIso, attempts: 0, lastError: null, failedAt: null, updatedAt: nowIso },
        setWhere: isNotNull(scheduledJobs.failedAt),
      }),
  )
})

export const removeJob = Effect.fn('Jobs.removeJob')(function* (kind: JobKind, subjectId: string) {
  const database = yield* Database
  yield* database.query((db) =>
    db.delete(scheduledJobs).where(and(eq(scheduledJobs.kind, kind), eq(scheduledJobs.subjectId, subjectId))),
  )
})

// WHY: A save can change a job while the job reads the directory. The changed job is newer, so it runs on its own turn.
const unchanged = (job: ScheduledJobRow) => and(eq(scheduledJobs.id, job.id), eq(scheduledJobs.updatedAt, job.updatedAt))

export const claimJob = Effect.fn('Jobs.claimJob')(function* (job: ScheduledJobRow) {
  const database = yield* Database
  const claimed = yield* database.query((db) =>
    db.delete(scheduledJobs).where(unchanged(job)).returning({ id: scheduledJobs.id }),
  )
  return claimed.length > 0
})

export const loadDueJobs = Effect.fn('Jobs.loadDueJobs')(function* (nowIso: string) {
  const database = yield* Database
  return yield* database.query((db) =>
    db
      .select()
      .from(scheduledJobs)
      .where(and(isNull(scheduledJobs.failedAt), lte(scheduledJobs.runAt, nowIso)))
      .orderBy(asc(scheduledJobs.runAt), asc(scheduledJobs.id))
      .limit(DUE_LIMIT),
  )
})

export const recordJobFailure = Effect.fn('Jobs.recordJobFailure')(function* (
  job: ScheduledJobRow,
  message: string,
  now: DateTime.Utc,
) {
  const database = yield* Database
  const attempts = job.attempts + 1
  const nowIso = DateTime.formatIso(now)
  yield* database.query((db) =>
    db
      .update(scheduledJobs)
      .set({
        attempts,
        lastError: message.slice(0, 2000),
        failedAt: attempts >= MAX_ATTEMPTS ? nowIso : null,
        runAt: DateTime.formatIso(DateTime.add(now, { minutes: 2 ** job.attempts })),
        updatedAt: nowIso,
      })
      .where(unchanged(job)),
  )
})

export const nextJobRunAt = Effect.fn('Jobs.nextJobRunAt')(function* () {
  const database = yield* Database
  const [next] = yield* database.query((db) =>
    db
      .select({ runAt: scheduledJobs.runAt })
      .from(scheduledJobs)
      .where(isNull(scheduledJobs.failedAt))
      .orderBy(asc(scheduledJobs.runAt))
      .limit(1),
  )
  return next?.runAt ?? null
})
