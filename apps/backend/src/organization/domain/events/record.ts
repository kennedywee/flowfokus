import { Effect } from 'effect'
import { Database, TransactionId } from '../../db/client.ts'
import { type ActorType, type EventPayloads, events, type EventType } from '../../db/schema.ts'
import { scheduleEventCleanup } from './cleanup.ts'

type Actor = { type: Exclude<ActorType, 'system'>; id: string } | { type: 'system'; id: null }

export interface Save {
  actor: Actor
  nowIso: string
}

type NewEvent = { [Type in EventType]: { type: Type; subjectId: string; payload: EventPayloads[Type] } }[EventType]

export const byStaff = (userId: string): Actor => ({ type: 'staff', id: userId })

export const byMember = (memberId: string): Actor => ({ type: 'member', id: memberId })

export const byStaffOrMember = (userId: string | null, memberId: string): Actor =>
  userId === null ? byMember(memberId) : byStaff(userId)

export const recordEvents = Effect.fn('Events.recordEvents')(function* (
  organizationId: string,
  added: readonly NewEvent[],
  { actor, nowIso }: Save,
) {
  if (added.length === 0) return
  const groupId = yield* TransactionId
  if (groupId === null) return yield* Effect.die(new Error('An event is recorded in the transaction of its save.'))
  const database = yield* Database
  const shared = { organizationId, actorType: actor.type, actorId: actor.id, groupId, occurredAt: nowIso }
  yield* database.batch((db) =>
    added.map((event) => db.insert(events).values({ id: crypto.randomUUID(), ...shared, ...event })),
  )
  yield* scheduleEventCleanup(organizationId, nowIso, nowIso)
})
