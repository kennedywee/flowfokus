import { and, asc, eq, isNotNull, isNull, lt, or, sql } from 'drizzle-orm'
import { DateTime, Effect } from 'effect'
import { Directory } from '../../directory/client.ts'
import { organizations, workosEvents } from '../../directory/schema.ts'
import { processWorkosEvent, STALE_PENDING_MS } from '../routes/webhooks/process-event.ts'
import { reconcileOrganization } from './reconcile.ts'

const MINUTE_MS = 60 * 1000
const MAX_ATTEMPTS = 20
const MAX_BACKOFF_MS = 60 * MINUTE_MS
const RECONCILE_AFTER = { hours: 6 }
const EVENTS_PER_RUN = 50
const ORGANIZATIONS_PER_RUN = 20

const retryDueEvents = Effect.fn('WorkosSync.retryDueEvents')(function* () {
  const directory = yield* Directory
  const now = yield* DateTime.now
  const nowIso = DateTime.formatIso(now)
  const unsettled = yield* directory.query((db) =>
    db
      .select()
      .from(workosEvents)
      .where(
        or(
          eq(workosEvents.status, 'pending'),
          and(eq(workosEvents.status, 'failed'), lt(workosEvents.attempts, MAX_ATTEMPTS)),
        ),
      )
      .orderBy(asc(workosEvents.updatedAt))
      .limit(EVENTS_PER_RUN),
  )
  const due = unsettled
    .filter(({ status, attempts, updatedAt }) => {
      const wait = status === 'pending' ? STALE_PENDING_MS : Math.min(2 ** attempts * MINUTE_MS, MAX_BACKOFF_MS)
      return DateTime.toEpochMillis(now) - Date.parse(updatedAt) >= wait
    })
    .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt))

  const statuses = yield* Effect.forEach(due, (event) =>
    directory
      .query((db) =>
        db
          .update(workosEvents)
          .set({ status: 'pending', attempts: event.attempts + 1, updatedAt: nowIso })
          .where(eq(workosEvents.id, event.id)),
      )
      .pipe(Effect.andThen(processWorkosEvent(event, nowIso))),
  )
  return { retried: statuses.length, failed: statuses.filter((status) => status === 'failed').length }
})

const findStaleOrganizations = Effect.fn('WorkosSync.findStaleOrganizations')(function* () {
  const directory = yield* Directory
  const staleBefore = DateTime.formatIso(DateTime.subtract(yield* DateTime.now, RECONCILE_AFTER))
  return yield* directory.query((db) =>
    db
      .select()
      .from(organizations)
      .where(
        and(
          isNotNull(organizations.workosId),
          isNull(organizations.workosDeletedAt),
          or(isNull(organizations.workosSyncedAt), lt(organizations.workosSyncedAt, staleBefore)),
        ),
      )
      // WHY: A random order keeps gyms that always fail from blocking the others.
      .orderBy(sql`random()`)
      .limit(ORGANIZATIONS_PER_RUN),
  )
})

export const runWorkosSync = Effect.fn('WorkosSync.run')(function* ({ slug }: { slug?: string } = {}) {
  const directory = yield* Directory
  const events = yield* retryDueEvents()
  const due = slug
    ? yield* directory.query((db) => db.select().from(organizations).where(eq(organizations.slug, slug)).limit(1))
    : yield* findStaleOrganizations()
  const results = yield* Effect.forEach(due, (organization) =>
    reconcileOrganization(organization).pipe(
      Effect.map((changes) => ({ slug: organization.slug, changes, error: null })),
      Effect.catch((error) => {
        console.error(`WorkOS sync of ${organization.slug} failed: ${error.message}`)
        return Effect.succeed({ slug: organization.slug, changes: 0, error: error.message })
      }),
    ),
  )
  return { events, organizations: results }
})
