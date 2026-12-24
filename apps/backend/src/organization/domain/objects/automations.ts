import { and, desc, eq, inArray, isNotNull, isNull, lt } from 'drizzle-orm'
import { DateTime, Effect } from 'effect'
import type { ApiError } from '../../../http/errors.ts'
import { dayInTimeZone, dayRangeInTimeZone } from '../../../http/time.ts'
import { Database, transact } from '../../db/client.ts'
import {
  type AutomationRunRow,
  automationRuns,
  automations,
  members,
  type MetaobjectDefinitionRow,
  metaobjectDefinitions,
  type MetaobjectEntryRow,
  metaobjectEntries,
  type StoredAutomation,
} from '../../db/schema.ts'
import { enqueueJob } from '../../jobs/queue.ts'
import { loadObjects } from './definitions.ts'
import { type LiveAutomation, loadLiveAutomations } from './live-automations.ts'
import { describeAutomation, fitsFilter } from './logic.ts'
import { loadLiveRows, nameOf } from './rows.ts'
import { applySets, type Moment, sameValues, saveValues } from './step.ts'

const MAX_RUNS_AT_ONCE = 50
export const SHOWN_RUNS = 50
const KEEP_RUNS_DAYS = 90

type Definition = MetaobjectDefinitionRow
type Outcome = { row: MetaobjectEntryRow; error: string | null }

const hasDates = (found: readonly StoredAutomation[]) => found.some(({ start }) => start.kind === 'date')

export const scheduleAutomations = Effect.fn('Objects.scheduleAutomations')(function* (
  definition: Pick<Definition, 'id' | 'organizationId'>,
  found: readonly StoredAutomation[],
  nowIso: string,
) {
  if (!hasDates(found)) return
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

interface RunOf {
  subjectId: string
  memberId?: string
  row: MetaobjectEntryRow | null
  error: string | null
}

export const recordRun = Effect.fnUntraced(function* (
  definition: Definition,
  { automation, rowId, versionId }: LiveAutomation,
  { subjectId, memberId, row, error }: RunOf,
  { dueOn, nowIso }: { dueOn: string | null; nowIso: string },
) {
  const result = {
    versionId,
    name: describeAutomation(definition, automation),
    status: error === null ? ('done' as const) : ('failed' as const),
    error,
    finishedAt: nowIso,
  }
  const run = {
    id: crypto.randomUUID(),
    organizationId: definition.organizationId,
    automationId: rowId,
    memberId,
    subjectId,
    entryId: row?.id,
    runKey: dueOn ?? crypto.randomUUID(),
    dueOn,
    createdAt: nowIso,
  }
  const database = yield* Database
  yield* database.query((db) =>
    db
      .insert(automationRuns)
      .values({ ...run, ...result })
      .onConflictDoUpdate({
        target: [automationRuns.automationId, automationRuns.subjectId, automationRuns.runKey],
        set: result,
      }),
  )
})

export const dropOldRuns = Effect.fnUntraced(function* ({ id, organizationId }: Definition, nowIso: string) {
  const before = DateTime.formatIso(DateTime.subtract(DateTime.makeUnsafe(nowIso), { days: KEEP_RUNS_DAYS }))
  const database = yield* Database
  yield* database.query((db) =>
    db.delete(automationRuns).where(
      and(
        eq(automationRuns.organizationId, organizationId),
        inArray(
          automationRuns.automationId,
          db
            .select({ id: automations.id })
            .from(automations)
            .where(and(eq(automations.organizationId, organizationId), eq(automations.metaobjectId, id), isNotNull(automations.appId))),
        ),
        isNull(automationRuns.dueOn),
        lt(automationRuns.finishedAt, before),
      ),
    ),
  )
})

export const runSavedAutomations = Effect.fn('Objects.runSavedAutomations')(function* (
  definition: Definition,
  saved: MetaobjectEntryRow,
  kind: 'added' | 'changed',
  moment: Moment,
) {
  const live = (yield* loadLiveAutomations(definition.organizationId)).get(definition.id) ?? []
  let row = saved
  for (const found of live) {
    const { automation } = found
    if (automation.start.kind !== kind) continue
    const outcome = yield* tryAction(definition, automation, row, moment)
    if (outcome.row === row && !outcome.error) continue
    yield* dropOldRuns(definition, moment.nowIso)
    yield* recordRun(definition, found, { subjectId: row.id, ...outcome }, { dueOn: null, nowIso: moment.nowIso })
    row = outcome.row
  }
  yield* scheduleAutomations(definition, live.map(({ automation }) => automation), moment.nowIso)
  return row
})

const addDays = (date: string, days: number) =>
  DateTime.formatIsoDate(DateTime.add(DateTime.makeUnsafe(`${date}T00:00:00Z`), { days }))

function dueDate({ start }: StoredAutomation, { values }: MetaobjectEntryRow): string | null {
  if (start.kind !== 'date') return null
  const date = values[start.field]
  return typeof date === 'string' ? addDays(date, start.days) : null
}

const keyOf = (run: Pick<AutomationRunRow, 'subjectId' | 'automationId' | 'dueOn'>) =>
  JSON.stringify([run.subjectId, run.automationId, run.dueOn])

const loadDatedRuns = Effect.fnUntraced(function* (organizationId: string, live: readonly LiveAutomation[]) {
  const ids = live.map(({ rowId }) => rowId)
  const database = yield* Database
  const runs = yield* database.query((db) =>
    db
      .select()
      .from(automationRuns)
      .where(
        and(
          eq(automationRuns.organizationId, organizationId),
          inArray(automationRuns.automationId, ids),
          isNotNull(automationRuns.dueOn),
        ),
      ),
  )
  return new Map(runs.map((run) => [keyOf(run), run]))
})

const isSettled = (run: AutomationRunRow | undefined, row: MetaobjectEntryRow, definition: Definition) => {
  if (run === undefined) return false
  const ranAt = run.finishedAt ?? run.createdAt
  return run.error === null || (ranAt >= (row.updatedAt ?? row.createdAt) && ranAt >= definition.updatedAt)
}

export const runDateAutomations = Effect.fn('Objects.runDateAutomations')(function* (
  { id: organizationId, timezone }: { id: string; timezone: string },
  objectId: string,
  { now, enabled }: { now: DateTime.Utc; enabled: boolean },
) {
  const definition = (yield* loadObjects(organizationId)).find((object) => object.definition.id === objectId)?.definition
  if (!definition) return
  const live = (yield* loadLiveAutomations(organizationId)).get(definition.id) ?? []
  if (!hasDates(live.map(({ automation }) => automation))) return
  const nowIso = DateTime.formatIso(now)
  const today = dayInTimeZone(now, timezone)
  let runs = 0
  if (enabled) {
    const past = yield* loadDatedRuns(organizationId, live)
    for (const saved of yield* loadLiveRows(definition)) {
      let row = saved
      for (const found of live) {
        const { automation } = found
        const dueOn = dueDate(automation, row)
        if (runs === MAX_RUNS_AT_ONCE || dueOn === null || dueOn > today || !findAction(definition, automation, row)) continue
        const key = keyOf({ subjectId: row.id, automationId: found.rowId, dueOn })
        if (isSettled(past.get(key), row, definition)) continue
        const outcome = yield* tryAction(definition, automation, row, { nowIso, today })
        yield* recordRun(definition, found, { subjectId: row.id, ...outcome }, { dueOn, nowIso })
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
      .select({ run: automationRuns, record: metaobjectEntries, definition: metaobjectDefinitions, memberName: members.name })
      .from(automationRuns)
      .innerJoin(automations, and(eq(automations.organizationId, organizationId), eq(automations.id, automationRuns.automationId)))
      .innerJoin(
        metaobjectDefinitions,
        and(eq(metaobjectDefinitions.organizationId, organizationId), eq(metaobjectDefinitions.id, automations.metaobjectId)),
      )
      .leftJoin(
        metaobjectEntries,
        and(eq(metaobjectEntries.organizationId, organizationId), eq(metaobjectEntries.id, automationRuns.entryId)),
      )
      .leftJoin(members, and(eq(members.organizationId, organizationId), eq(members.id, automationRuns.memberId)))
      .where(and(eq(automationRuns.organizationId, organizationId), eq(automations.appId, appId)))
      .orderBy(desc(automationRuns.finishedAt), desc(automationRuns.id))
      .limit(SHOWN_RUNS),
  )
  return rows.map(({ run, record, definition, memberName }) => ({
    id: run.id,
    automation: run.name,
    object_name: definition.name,
    entry_name: record ? nameOf(definition, record.values, record.handle ?? record.id) : (memberName ?? ''),
    ran_at: run.finishedAt ?? run.createdAt,
    error: run.error,
  }))
})
