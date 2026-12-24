import type { Permission, Schemas } from '@flowfokus/api'
import { and, eq, inArray, isNull } from 'drizzle-orm'
import { Effect } from 'effect'
import type { OrganizationRow } from '../../../directory/schema.ts'
import { Database } from '../../db/client.ts'
import { type MetaobjectDefinitionRow, metaobjectDefinitions, type StoredValues } from '../../db/schema.ts'
import { loadLiveApps } from '../live-apps.ts'
import { loadPriceFacts } from '../objects/prices.ts'
import { loadLiveRows, nameOf } from '../objects/rows.ts'
import { findRecordKind, type RecordName } from '../records/fields.ts'
import { loadRecords } from '../records/load.ts'
import { dayOf, type RecordFilter, type RecordReader, timeOf } from '../records/reader.ts'

export interface Moment {
  nowIso: string
  today: string
}

export type Asked =
  | { on: 'booking'; memberId: string; session: { id: string } | { programId: string; hostId: string; startsAt: string } }
  | { on: 'sale'; memberId: string; priceId: string }

type Decision = Schemas['AppDecision']
type Session = { id: string | null; program: string; date: string; time: string; weekday: number }
type Fact = { id: string; name: string; values: Record<string, unknown> }

interface Subject {
  member: Fact
  program: Fact | null
  session: Session | null
  price: Schemas['OfferedPrice'] | null
}

export interface Question {
  organizationId: string
  source: string
  decision: Decision
  input: Subject & { today: string; records: Record<string, Fact[]> }
}

// WHY: The person who books or buys may see less than the business. The code decides for the business, and only its reason comes back.
const EVERYTHING: readonly Permission[] = ['members:read', 'programs:read', 'products:read', 'purchases:read']

const toFact = ({ id, display_name: name, values }: Pick<Schemas['ObjectEntry'], 'id' | 'display_name' | 'values'>): Fact => ({ id, name, values })

const loadFact = Effect.fnUntraced(function* (reader: RecordReader, record: RecordName, id: string) {
  const kind = findRecordKind(`$${record}s`)
  if (!kind) return null
  const [entry] = (yield* loadRecords(reader, kind, { ids: [id] })).entries
  return entry ? toFact(entry) : null
})

export const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay()

const loadSubject = Effect.fnUntraced(function* (reader: RecordReader, asked: Asked) {
  const member = yield* loadFact(reader, 'member', asked.memberId)
  if (!member) return null
  if (asked.on === 'sale') {
    const price = yield* loadPriceFacts(reader.organization.id, asked.priceId)
    return price ? ({ member, program: null, session: null, price } satisfies Subject) : null
  }
  const { session: wanted } = asked
  let session: Session
  if ('id' in wanted) {
    const found = yield* loadFact(reader, 'session', wanted.id)
    if (!found) return null
    const { program, date, time } = found.values as { program: string; date: string; time: string }
    session = { id: found.id, program, date, time, weekday: weekdayOf(date) }
  } else {
    const date = dayOf(wanted.startsAt, reader)
    session = { id: null, program: wanted.programId, date, time: timeOf(wanted.startsAt, reader), weekday: weekdayOf(date) }
  }
  const program = yield* loadFact(reader, 'program', session.program)
  return program ? ({ member, program, session, price: null } satisfies Subject) : null
})

const loadOwnObjects = Effect.fnUntraced(function* (organizationId: string, appId: string, types: readonly string[]) {
  if (types.length === 0) return []
  const database = yield* Database
  return yield* database.query((db) =>
    db
      .select()
      .from(metaobjectDefinitions)
      .where(
        and(
          eq(metaobjectDefinitions.organizationId, organizationId),
          eq(metaobjectDefinitions.appId, appId),
          isNull(metaobjectDefinitions.archivedAt),
          inArray(metaobjectDefinitions.type, [...types]),
        ),
      ),
  )
})

const loadOwnFacts = Effect.fnUntraced(function* (definition: MetaobjectDefinitionRow, { member, program }: Subject) {
  const subjects = { member: member.id, program: program?.id }
  const isAbout = (values: StoredValues) =>
    definition.fields.every(({ id, reference_target: target }) => {
      if (target !== 'member' && target !== 'program') return true
      return values[id] === undefined || subjects[target] === undefined || values[id] === subjects[target]
    })
  const rows = (yield* loadLiveRows(definition)).filter(({ values }) => isAbout(values))
  return rows.map(({ id, handle, values }): Fact => ({ id, name: nameOf(definition, values, handle ?? id), values }))
})

const loadReads = Effect.fnUntraced(function* (reader: RecordReader, appId: string, { reads }: Decision, subject: Subject) {
  const owned = yield* loadOwnObjects(reader.organization.id, appId, reads.map(({ object_type: type }) => type))
  const records: Record<string, Fact[]> = {}
  for (const { as, object_type: type } of reads) {
    const kind = findRecordKind(type)
    const definition = owned.find((candidate) => candidate.type === type)
    const filter: RecordFilter = { memberId: subject.member.id }
    if (kind) records[as] = (yield* loadRecords(reader, kind, filter)).entries.map(toFact)
    else records[as] = definition ? yield* loadOwnFacts(definition, subject) : []
  }
  return records
})

export const loadQuestions = Effect.fn('Decisions.loadQuestions')(function* (
  organization: OrganizationRow,
  asked: readonly Asked[],
  { nowIso, today }: Moment,
) {
  const deciding = (yield* loadLiveApps(organization.id)).filter(({ manifest }) => manifest.decisions?.length)
  const questions: Question[] = []
  if (deciding.length === 0) return questions
  const reader: RecordReader = { organization, permissions: EVERYTHING, nowIso }
  for (const one of asked) {
    const decisions = deciding.flatMap(({ appId, manifest }) =>
      (manifest.decisions ?? []).flatMap((decision) => (decision.asked === one.on ? [{ appId, source: manifest.code ?? '', decision }] : [])),
    )
    const subject = decisions.length > 0 ? yield* loadSubject(reader, one) : null
    if (!subject) continue
    for (const { appId, source, decision } of decisions) {
      const records = yield* loadReads(reader, appId, decision, subject)
      questions.push({ organizationId: organization.id, source, decision, input: { ...subject, today, records } })
    }
  }
  return questions
})
