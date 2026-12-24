import { and, asc, eq, gt, isNotNull, isNull } from 'drizzle-orm'
import { Cause, DateTime, Effect, Option } from 'effect'
import { type ApiError, apiError } from '../../../http/errors.ts'
import { Database, type DatabaseError, transact } from '../../db/client.ts'
import {
  type AutomationRunRow,
  automationRuns,
  automationRunSteps,
  automations,
  automationVersions,
  bookings,
  type MemberRow,
  members,
  membershipPeriods,
  memberships,
  programs,
  type StepOutput,
} from '../../db/schema.ts'
import { enqueueJob } from '../../jobs/queue.ts'
import { explain, insertEntry, requireObject } from '../objects/index.ts'
import { type Business, dateText, fillText, timeText } from './facts.ts'
import { type Graph, nextNode, type StepNode, triggerNode } from './graph.ts'
import { dayOf, waitDays } from './time.ts'

const UNEXPECTED = 'Something went wrong, so nothing changed.'

interface Context {
  business: Business
  run: AutomationRunRow
  member: MemberRow
  nowIso: string
}

interface Result {
  status: 'waiting' | 'done' | 'skipped' | 'failed'
  reason?: string
  output?: StepOutput
  continuesAt?: string
  entryId?: string
}

type NodeOf<Kind extends StepNode['kind']> = Extract<StepNode, { kind: Kind }>

const loadProgramName = Effect.fnUntraced(function* (organizationId: string, id: string | undefined) {
  if (id === undefined) return undefined
  const database = yield* Database
  const [program] = yield* database.query((db) =>
    db.select({ name: programs.name }).from(programs).where(and(eq(programs.organizationId, organizationId), eq(programs.id, id))),
  )
  return program?.name
})

const loadTexts = Effect.fnUntraced(function* ({ business, run, member }: Context) {
  const { ends_at: endsAt, starts_at: startsAt, program_id: programId } = run.facts
  const programName = yield* loadProgramName(business.id, programId)
  return {
    member_name: member.name,
    business_name: business.name,
    ...(programName === undefined ? {} : { program_name: programName }),
    ...(endsAt === undefined ? {} : { end_date: dateText(endsAt, business.timezone) }),
    ...(startsAt === undefined
      ? {}
      : { session_date: dateText(startsAt, business.timezone), session_time: timeText(startsAt, business.timezone) }),
  }
})

const hasLaterPeriod = Effect.fnUntraced(function* ({ business, run, member }: Context) {
  const database = yield* Database
  const [later] = yield* database.query((db) =>
    db
      .select({ id: membershipPeriods.id })
      .from(membershipPeriods)
      .innerJoin(memberships, and(eq(memberships.organizationId, business.id), eq(memberships.id, membershipPeriods.membershipId)))
      .where(
        and(
          eq(membershipPeriods.organizationId, business.id),
          eq(memberships.memberId, member.id),
          isNull(membershipPeriods.revokedAt),
          gt(membershipPeriods.endsAt, run.facts.ends_at ?? ''),
        ),
      )
      .limit(1),
  )
  return later !== undefined
})

const hasNewBooking = Effect.fnUntraced(function* ({ business, run, member }: Context) {
  const database = yield* Database
  const [booking] = yield* database.query((db) =>
    db
      .select({ id: bookings.id })
      .from(bookings)
      .where(
        and(
          eq(bookings.organizationId, business.id),
          eq(bookings.memberId, member.id),
          isNull(bookings.cancelledAt),
          isNotNull(bookings.confirmedAt),
          gt(bookings.confirmedAt, run.createdAt),
        ),
      )
      .limit(1),
  )
  return booking !== undefined
})

// WHY: No email service is connected yet, so this keeps the text on the step and sends nothing.
const writeEmail = Effect.fnUntraced(function* ({ settings }: NodeOf<'send_email'>, context: Context) {
  if (settings.category === 'marketing' && context.member.marketingOptOutAt !== null) {
    const skipped: Result = { status: 'skipped', reason: 'The member gets no marketing email.' }
    return skipped
  }
  const texts = yield* loadTexts(context)
  const email = { subject: fillText(settings.subject, texts), body: fillText(settings.body, texts) }
  const written: Result = { status: 'done', output: { email } }
  return written
})

const addEntry = Effect.fnUntraced(function* ({ settings }: NodeOf<'add_entry'>, { business, run, member, nowIso }: Context) {
  const object = yield* requireObject(business.id, settings.object_id ?? '').pipe(
    Effect.catchTag('ApiError', () => apiError(422, 'validation_failed', 'The metaobject is not there any more.')),
  )
  const { definition } = object
  if (definition.appId !== null) return yield* apiError(422, 'validation_failed', 'This metaobject belongs to an app.')
  const { program_id: program, starts_at: startsAt } = run.facts
  const facts: Partial<Record<string, string>> = {
    member: member.id,
    member_name: member.name,
    program,
    program_name: yield* loadProgramName(business.id, program),
    session_date: startsAt === undefined ? undefined : dayOf(startsAt, business.timezone),
  }
  const dates = new Set(definition.fields.flatMap(({ id, kind }) => (kind === 'date' ? [id] : [])))
  const values = Object.fromEntries(
    settings.adds.map((fill) => {
      if ('from' in fill) return [fill.field, facts[fill.from]]
      return [fill.field, dates.has(fill.field) ? dayOf(nowIso, business.timezone) : fill.value]
    }),
  )
  const save = { nowIso, actor: { type: 'automation', id: run.automationId }, recordedByUserId: null } as const
  const row = yield* insertEntry(object, { values }, save).pipe(
    Effect.catchTag('ApiError', (error) => apiError(422, 'validation_failed', explain(definition, error))),
  )
  const added: Result = { status: 'done', entryId: row.id }
  return added
})

const answer = (yes: boolean): Result => ({ status: 'done', output: { answer: yes ? 'yes' : 'no' } })

const take = (node: StepNode, context: Context): Effect.Effect<Result, ApiError | DatabaseError, Database> => {
  switch (node.kind) {
    case 'condition':
      return Effect.map(node.settings.check === 'has_booking' ? hasNewBooking(context) : hasLaterPeriod(context), answer)
    case 'send_email':
      return writeEmail(node, context)
    case 'wait':
      return Effect.succeed<Result>({
        status: 'waiting',
        continuesAt: waitDays(context.nowIso, node.settings.days, context.business.timezone),
      })
    case 'add_entry':
      return addEntry(node, context)
  }
}

// WHY: One step that breaks must not undo the steps before it, so it is undone alone and the run says why.
const takeSafely = (node: StepNode, context: Context) =>
  take(node, context).pipe(
    transact,
    Effect.catchCause((cause) =>
      Effect.gen(function* () {
        const failure = Option.getOrNull(Cause.findErrorOption(cause))
        const known = failure?._tag === 'ApiError' ? failure.message : null
        if (known === null) yield* Effect.logError('A step of an automation failed.', cause)
        const failed: Result = { status: 'failed', reason: known ?? UNEXPECTED }
        return failed
      }),
    ),
  )

const loadRun = Effect.fnUntraced(function* (organizationId: string, id: string) {
  const database = yield* Database
  const [found] = yield* database.query((db) =>
    db
      .select({ run: automationRuns, member: members, graph: automationVersions.graph })
      .from(automationRuns)
      .innerJoin(
        automations,
        and(eq(automations.organizationId, organizationId), eq(automations.id, automationRuns.automationId), isNull(automations.appId)),
      )
      .innerJoin(automationVersions, and(eq(automationVersions.organizationId, organizationId), eq(automationVersions.id, automationRuns.versionId)))
      .innerJoin(members, and(eq(members.organizationId, organizationId), eq(members.id, automationRuns.memberId)))
      .where(and(eq(automationRuns.organizationId, organizationId), eq(automationRuns.id, id))),
  )
  return found
})

const loadSteps = Effect.fnUntraced(function* ({ id, organizationId }: AutomationRunRow) {
  const database = yield* Database
  return yield* database.query((db) =>
    db
      .select()
      .from(automationRunSteps)
      .where(and(eq(automationRunSteps.organizationId, organizationId), eq(automationRunSteps.runId, id)))
      .orderBy(asc(automationRunSteps.position)),
  )
})

const saveStep = Effect.fnUntraced(function* ({ run, nowIso }: Context, node: StepNode, position: number, result: Result) {
  const { status, reason, output, continuesAt } = result
  const step = { id: crypto.randomUUID(), organizationId: run.organizationId, runId: run.id, nodeId: node.id, position, kind: node.kind }
  const database = yield* Database
  yield* database.query((db) =>
    db.insert(automationRunSteps).values({ ...step, status, reason, output, continuesAt, createdAt: nowIso, updatedAt: nowIso }),
  )
})

const saveRun = Effect.fnUntraced(function* ({ id, organizationId }: AutomationRunRow, change: Partial<AutomationRunRow>) {
  const database = yield* Database
  yield* database.query((db) =>
    db.update(automationRuns).set(change).where(and(eq(automationRuns.organizationId, organizationId), eq(automationRuns.id, id))),
  )
})

export const advanceRun = Effect.fn('Automations.advanceRun')(function* (business: Business, runId: string, now: DateTime.Utc) {
  const found = yield* loadRun(business.id, runId)
  if (!found || found.run.finishedAt !== null) return
  const { run, member } = found
  const graph = found.graph as Graph
  const nowIso = DateTime.formatIso(now)
  const context: Context = { business, run, member, nowIso }
  const steps = yield* loadSteps(run)
  const last = steps.at(-1)
  if (last?.status === 'waiting') {
    if (last.continuesAt !== null && last.continuesAt > nowIso) {
      return yield* enqueueJob(business.id, { kind: 'advance_automation_run', subjectId: runId, runAt: last.continuesAt }, nowIso)
    }
    const database = yield* Database
    yield* database.query((db) =>
      db
        .update(automationRunSteps)
        .set({ status: 'done', updatedAt: nowIso })
        .where(and(eq(automationRunSteps.organizationId, business.id), eq(automationRunSteps.id, last.id))),
    )
  }
  let position = steps.length
  let node = nextNode(graph, last?.nodeId ?? triggerNode(graph)?.id ?? '')
  while (node) {
    const result = yield* takeSafely(node, context)
    yield* saveStep(context, node, position, result)
    if (result.entryId !== undefined) yield* saveRun(run, { entryId: result.entryId })
    if (result.status === 'failed') return yield* saveRun(run, { status: 'failed', error: result.reason, finishedAt: nowIso })
    if (result.continuesAt !== undefined) {
      yield* saveRun(run, { status: 'waiting' })
      return yield* enqueueJob(business.id, { kind: 'advance_automation_run', subjectId: runId, runAt: result.continuesAt }, nowIso)
    }
    position += 1
    node = nextNode(graph, node.id, result.output?.answer)
  }
  yield* saveRun(run, { status: 'done', finishedAt: nowIso })
})
