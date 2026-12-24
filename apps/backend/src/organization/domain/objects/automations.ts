import { and, desc, eq, isNotNull, isNull, lt } from 'drizzle-orm'
import { DateTime, Effect } from 'effect'
import type { ApiError } from '../../../http/errors.ts'
import { dayInTimeZone, dayRangeInTimeZone } from '../../../http/time.ts'
import { Database, transact } from '../../db/client.ts'
import {
  automationFailures,
  type AutomationRunRow,
  automationRuns,
  type MetaobjectDefinitionRow,
  metaobjectDefinitions,
  type MetaobjectEntryRow,
  metaobjectEntries,
  type StoredAutomation,
} from '../../db/schema.ts'
import { enqueueJob } from '../../jobs/queue.ts'
import { loadObjects } from './definitions.ts'
import { describeAutomation, fitsFilter } from './logic.ts'
import { loadLiveRows, nameOf } from './rows.ts'
import { applySets, type Moment, sameValues, saveValues } from './step.ts'

const MAX_RUNS_AT_ONCE = 50
export const SHOWN_RUNS = 50
const KEEP_RUNS_DAYS = 90

type Definition = MetaobjectDefinitionRow
type Outcome = { row: MetaobjectEntryRow; error: string | null }

const hasDates = ({ automations }: Pick<Definition, 'automations'>) => automations.some(({ start }) => start.kind === 'date')

export const scheduleAutomations = Effect.fn('Objects.scheduleAutomations')(function* (
  definition: Pick<Definition, 'id' | 'organizationId' | 'automations'>,
  nowIso: string,
) {
  if (!hasDates(definition)) return
  const job = { kind: 'run_automations', subjectId: definition.id, runAt: nowIso } as const
  yield* enqueueJob(definition.organizationId, job, nowIso)
})

export function explain({ fields }: Definition, { message, details }: ApiError): string {
  const problems = Object.entries(details ?? {}).map(([id, [problem]]) => {
    const label = fields.find((field) => field.id === id)?.label ?? id
    return `${label} ${problem ?? 'is not valid'}.`
  })
  return problems.length > 0 ? problems.join(' ') : message
}

const findAction = ({ actions }: Definition, { action }: StoredAutomation, row: MetaobjectEntryRow) =>
  actions.find(({ id, when }) => id === action && fitsFilter(when, row.values))

export const tryAction = (definition: Definition, automation: StoredAutomation, row: MetaobjectEntryRow, moment: Moment) => {
  const action = findAction(definition, automation, row)
  const values = action ? applySets(row.values, definition.fields, action, moment.today) : row.values
  if (sameValues(values, row.values)) return Effect.succeed<Outcome>({ row, error: null })
  const save = { actor: { type: 'automation', id: automation.id }, nowIso: moment.nowIso } as const
  return saveValues(definition, row, values, save).pipe(
    transact,
    Effect.map((saved): Outcome => ({ row: saved, error: null })),
    Effect.catchTag('ApiError', (error) => Effect.succeed<Outcome>({ row, error: explain(definition, error) })),
  )
}

export const recordRun = Effect.fnUntraced(function* (
  definition: Definition,
  automation: StoredAutomation,
  { row, error }: Outcome,
  { dueOn, nowIso }: { dueOn: string | null; nowIso: string },
) {
  const { id: definitionId, organizationId } = definition
  const result = { label: describeAutomation(definition, automation), error, ranAt: nowIso }
  const run = { id: crypto.randomUUID(), organizationId, definitionId, entryId: row.id, automationId: automation.id, dueOn }
  const database = yield* Database
  yield* database.query((db) =>
    db
      .insert(automationRuns)
      .values({ ...run, ...result })
      .onConflictDoUpdate({
        target: [automationRuns.entryId, automationRuns.automationId, automationRuns.dueOn],
        set: result,
      }),
  )
})

export const dropOldRuns = Effect.fnUntraced(function* ({ id, organizationId }: Definition, nowIso: string) {
  const before = DateTime.formatIso(DateTime.subtract(DateTime.makeUnsafe(nowIso), { days: KEEP_RUNS_DAYS }))
  const database = yield* Database
  yield* database.batch((db) => [
    db
      .delete(automationRuns)
      .where(
        and(
          eq(automationRuns.organizationId, organizationId),
          eq(automationRuns.definitionId, id),
          isNull(automationRuns.dueOn),
          lt(automationRuns.ranAt, before),
        ),
      ),
    db
      .delete(automationFailures)
      .where(
        and(
          eq(automationFailures.organizationId, organizationId),
          eq(automationFailures.definitionId, id),
          lt(automationFailures.ranAt, before),
        ),
      ),
  ])
})

export const recordFailure = Effect.fnUntraced(function* (
  definition: Definition,
  automation: StoredAutomation,
  { memberName, error, nowIso }: { memberName: string; error: string; nowIso: string },
) {
  const { id: definitionId, organizationId } = definition
  const label = describeAutomation(definition, automation)
  const database = yield* Database
  yield* database.query((db) =>
    db.insert(automationFailures).values({
      id: crypto.randomUUID(),
      organizationId,
      definitionId,
      automationId: automation.id,
      label,
      memberName,
      error,
      ranAt: nowIso,
    }),
  )
})

export const runSavedAutomations = Effect.fn('Objects.runSavedAutomations')(function* (
  definition: Definition,
  saved: MetaobjectEntryRow,
  kind: 'added' | 'changed',
  moment: Moment,
) {
  let row = saved
  for (const automation of definition.automations) {
    if (automation.start.kind !== kind) continue
    const outcome = yield* tryAction(definition, automation, row, moment)
    if (outcome.row === row && !outcome.error) continue
    yield* dropOldRuns(definition, moment.nowIso)
    yield* recordRun(definition, automation, outcome, { dueOn: null, nowIso: moment.nowIso })
    row = outcome.row
  }
  yield* scheduleAutomations(definition, moment.nowIso)
  return row
})

const addDays = (date: string, days: number) =>
  DateTime.formatIsoDate(DateTime.add(DateTime.makeUnsafe(`${date}T00:00:00Z`), { days }))

function dueDate({ start }: StoredAutomation, { values }: MetaobjectEntryRow): string | null {
  if (start.kind !== 'date') return null
  const date = values[start.field]
  return typeof date === 'string' ? addDays(date, start.days) : null
}

const runKey = (run: Pick<AutomationRunRow, 'entryId' | 'automationId' | 'dueOn'>) =>
  JSON.stringify([run.entryId, run.automationId, run.dueOn])

const loadDatedRuns = Effect.fnUntraced(function* ({ id, organizationId }: Definition) {
  const database = yield* Database
  const runs = yield* database.query((db) =>
    db
      .select()
      .from(automationRuns)
      .where(
        and(
          eq(automationRuns.organizationId, organizationId),
          eq(automationRuns.definitionId, id),
          isNotNull(automationRuns.dueOn),
        ),
      ),
  )
  return new Map(runs.map((run) => [runKey(run), run]))
})

const isSettled = (run: AutomationRunRow | undefined, row: MetaobjectEntryRow, definition: Definition) =>
  run !== undefined &&
  (run.error === null || (run.ranAt >= (row.updatedAt ?? row.createdAt) && run.ranAt >= definition.updatedAt))

export const runDateAutomations = Effect.fn('Objects.runDateAutomations')(function* (
  { id: organizationId, timezone }: { id: string; timezone: string },
  objectId: string,
  { now, enabled }: { now: DateTime.Utc; enabled: boolean },
) {
  const definition = (yield* loadObjects(organizationId)).find((object) => object.definition.id === objectId)?.definition
  if (!definition || !hasDates(definition)) return
  const nowIso = DateTime.formatIso(now)
  const today = dayInTimeZone(now, timezone)
  let runs = 0
  if (enabled) {
    const past = yield* loadDatedRuns(definition)
    for (const saved of yield* loadLiveRows(definition)) {
      let row = saved
      for (const automation of definition.automations) {
        const dueOn = dueDate(automation, row)
        if (runs === MAX_RUNS_AT_ONCE || dueOn === null || dueOn > today || !findAction(definition, automation, row)) continue
        const key = runKey({ entryId: row.id, automationId: automation.id, dueOn })
        if (isSettled(past.get(key), row, definition)) continue
        const outcome = yield* tryAction(definition, automation, row, { nowIso, today })
        yield* recordRun(definition, automation, outcome, { dueOn, nowIso })
        row = outcome.row
        runs += 1
      }
    }
  }
  const tomorrow = DateTime.formatIso(dayRangeInTimeZone(now, timezone, 1).to)
  const runAt = runs === MAX_RUNS_AT_ONCE ? nowIso : tomorrow
  yield* enqueueJob(organizationId, { kind: 'run_automations', subjectId: objectId, runAt }, nowIso)
})

export const loadRuns = Effect.fn('Objects.loadRuns')(function* (organizationId: string, appId: string) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ run: automationRuns, record: metaobjectEntries, definition: metaobjectDefinitions })
      .from(automationRuns)
      .innerJoin(
        metaobjectDefinitions,
        and(eq(metaobjectDefinitions.organizationId, organizationId), eq(metaobjectDefinitions.id, automationRuns.definitionId)),
      )
      .innerJoin(
        metaobjectEntries,
        and(eq(metaobjectEntries.organizationId, organizationId), eq(metaobjectEntries.id, automationRuns.entryId)),
      )
      .where(and(eq(automationRuns.organizationId, organizationId), eq(metaobjectDefinitions.appId, appId)))
      .orderBy(desc(automationRuns.ranAt), desc(automationRuns.id))
      .limit(SHOWN_RUNS),
  )
  const failures = yield* database.query((db) =>
    db
      .select({ failure: automationFailures, objectName: metaobjectDefinitions.name })
      .from(automationFailures)
      .innerJoin(
        metaobjectDefinitions,
        and(eq(metaobjectDefinitions.organizationId, organizationId), eq(metaobjectDefinitions.id, automationFailures.definitionId)),
      )
      .where(and(eq(automationFailures.organizationId, organizationId), eq(metaobjectDefinitions.appId, appId)))
      .orderBy(desc(automationFailures.ranAt), desc(automationFailures.id))
      .limit(SHOWN_RUNS),
  )
  const runs = [
    ...rows.map(({ run, record, definition }) => ({
      id: run.id,
      automation: run.label,
      object_name: definition.name,
      entry_name: nameOf(definition, record.values, record.handle ?? record.id),
      ran_at: run.ranAt,
      error: run.error,
    })),
    ...failures.map(({ failure, objectName }) => ({
      id: failure.id,
      automation: failure.label,
      object_name: objectName,
      entry_name: failure.memberName,
      ran_at: failure.ranAt,
      error: failure.error,
    })),
  ]
  return runs.sort((a, b) => b.ran_at.localeCompare(a.ran_at)).slice(0, SHOWN_RUNS)
})
