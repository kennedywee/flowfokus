import type { Schemas } from '@flowfokus/api'
import { and, asc, desc, eq, inArray, isNull, lt, ne } from 'drizzle-orm'
import { DateTime, Effect } from 'effect'
import { Database } from '../../db/client.ts'
import {
  type AutomationRunRow,
  automationRuns,
  automationRunSteps,
  automations,
  members,
} from '../../db/schema.ts'
import { enqueueJob } from '../../jobs/queue.ts'

const KEEP_RUNS_DAYS = 90
const SHOWN_RUNS = 50
const OPEN: AutomationRunRow['status'][] = ['running', 'waiting']

export interface Due {
  memberId: string
  subjectId: string
  runKey: string
  dueOn: string | null
  facts: Record<string, string>
}

export const addRuns = Effect.fn('Automations.addRuns')(function* (
  automation: { id: string; organizationId: string; name: string; versionId: string },
  due: readonly Due[],
  nowIso: string,
) {
  const { id: automationId, organizationId, name, versionId } = automation
  const database = yield* Database
  for (const start of due) {
    const run = { id: crypto.randomUUID(), organizationId, automationId, versionId, name, ...start }
    const added = yield* database.query((db) =>
      db
        .insert(automationRuns)
        .values({ ...run, status: 'running', createdAt: nowIso })
        .onConflictDoNothing({ target: [automationRuns.automationId, automationRuns.subjectId, automationRuns.runKey] })
        .returning({ id: automationRuns.id }),
    )
    if (added.length === 0) continue
    yield* enqueueJob(organizationId, { kind: 'advance_automation_run', subjectId: run.id, runAt: nowIso }, nowIso)
  }
})

export const stopRuns = Effect.fn('Automations.stopRuns')(function* (
  { id, organizationId }: { id: string; organizationId: string },
  nowIso: string,
) {
  const database = yield* Database
  const open = and(
    eq(automationRuns.organizationId, organizationId),
    eq(automationRuns.automationId, id),
    inArray(automationRuns.status, OPEN),
  )
  yield* database.batch((db) => [
    db
      .update(automationRunSteps)
      .set({ status: 'skipped', reason: 'The automation was turned off.', updatedAt: nowIso })
      .where(
        and(
          eq(automationRunSteps.organizationId, organizationId),
          eq(automationRunSteps.status, 'waiting'),
          inArray(automationRunSteps.runId, db.select({ id: automationRuns.id }).from(automationRuns).where(open)),
        ),
      ),
    db.update(automationRuns).set({ status: 'stopped', finishedAt: nowIso }).where(open),
  ])
})

export const dropFinishedRuns = Effect.fn('Automations.dropFinishedRuns')(function* (organizationId: string, nowIso: string) {
  const before = DateTime.formatIso(DateTime.subtract(DateTime.makeUnsafe(nowIso), { days: KEEP_RUNS_DAYS }))
  const database = yield* Database
  yield* database.batch((db) => {
    const own = db
      .select({ id: automations.id })
      .from(automations)
      .where(and(eq(automations.organizationId, organizationId), isNull(automations.appId)))
    const old = and(
      eq(automationRuns.organizationId, organizationId),
      inArray(automationRuns.automationId, own),
      lt(automationRuns.finishedAt, before),
      // WHY: A birthday run has its year as key. Without it, a birthday that staff correct later would start again in the same year.
      ne(automationRuns.runKey, nowIso.slice(0, 4)),
    )
    return [
      db
        .delete(automationRunSteps)
        .where(
          and(
            eq(automationRunSteps.organizationId, organizationId),
            inArray(automationRunSteps.runId, db.select({ id: automationRuns.id }).from(automationRuns).where(old)),
          ),
        ),
      db.delete(automationRuns).where(old),
    ]
  })
})

const serializeStep = (step: typeof automationRunSteps.$inferSelect): Schemas['AutomationRunStep'] => ({
  node_id: step.nodeId,
  kind: step.kind,
  status: step.status,
  reason: step.reason,
  continues_at: step.continuesAt,
  // WHY: No email service is connected yet, so the history must never say that a member got this email.
  email: step.output.email ? { ...step.output.email, sent: false } : null,
  answer: step.output.answer ?? null,
  at: step.updatedAt,
})

export const loadAutomationRuns = Effect.fn('Automations.loadRuns')(function* (organizationId: string, automationId?: string) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ run: automationRuns, member: { id: members.id, name: members.name } })
      .from(automationRuns)
      .innerJoin(automations, and(eq(automations.organizationId, organizationId), eq(automations.id, automationRuns.automationId)))
      .innerJoin(members, and(eq(members.organizationId, organizationId), eq(members.id, automationRuns.memberId)))
      .where(
        and(
          eq(automationRuns.organizationId, organizationId),
          isNull(automations.appId),
          automationId === undefined ? undefined : eq(automations.id, automationId),
        ),
      )
      .orderBy(desc(automationRuns.createdAt), desc(automationRuns.id))
      .limit(SHOWN_RUNS),
  )
  const ids = rows.map(({ run }) => run.id)
  const steps = yield* database.query((db) =>
    db
      .select()
      .from(automationRunSteps)
      .where(and(eq(automationRunSteps.organizationId, organizationId), inArray(automationRunSteps.runId, ids)))
      .orderBy(asc(automationRunSteps.position)),
  )
  return rows.map(
    ({ run, member }): Schemas['AutomationRun'] => ({
      id: run.id,
      automation_id: run.automationId,
      automation: run.name,
      member,
      status: run.status,
      error: run.error,
      created_at: run.createdAt,
      finished_at: run.finishedAt,
      steps: steps.filter(({ runId }) => runId === run.id).map(serializeStep),
    }),
  )
})
