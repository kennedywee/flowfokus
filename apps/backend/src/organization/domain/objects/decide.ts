import type { Permission } from '@flowfokus/api'
import { and, eq } from 'drizzle-orm'
import { Effect, Predicate } from 'effect'
import { type ApiError, apiError } from '../../../http/errors.ts'
import { AppCode } from '../../../sandbox/service.ts'
import { Database } from '../../db/client.ts'
import { appVersions, type StoredAction, type StoredField, type StoredValues } from '../../db/schema.ts'
import { checkValues } from '../forms/values.ts'
import { findRecordKind } from '../records/fields.ts'
import { loadRecords } from '../records/load.ts'
import type { RecordReader } from '../records/reader.ts'
import { loadOfferedPrices, loadOfferedPriceIds } from './prices.ts'
import { findMissingReferences, loadReferenceNames } from './references.ts'
import { readableTargets } from './rows.ts'

const MAX_REFUSAL = 200

export type CodeAction = StoredAction & Required<Pick<StoredAction, 'code'>>
export interface Decision {
  values: StoredValues
  emptied: string[]
}

interface Facts {
  prices?: unknown
  members?: Record<string, { id: string; name: string; values: StoredValues }>
}

export const usesCode = (action: StoredAction): action is CodeAction => action.code !== undefined

export const loadLiveCode = Effect.fnUntraced(function* (organizationId: string, appId: string | null) {
  if (!appId) return null
  const database = yield* Database
  const [live] = yield* database.query((db) =>
    db
      .select({ manifest: appVersions.manifest })
      .from(appVersions)
      .where(and(eq(appVersions.organizationId, organizationId), eq(appVersions.appId, appId), eq(appVersions.status, 'live')))
      .limit(1),
  )
  return live?.manifest.code ?? null
})

export const loadFacts = Effect.fnUntraced(function* (
  { code }: CodeAction,
  reader: RecordReader,
  { fields, values }: { fields: readonly StoredField[]; values: StoredValues },
) {
  const needed = { prices: 'products:read', members: 'members:read' } as const
  for (const fact of code.reads) {
    if (reader.permissions.includes(needed[fact])) continue
    return yield* apiError(403, 'forbidden', `This action needs the ${needed[fact]} permission.`)
  }
  const facts: Facts = {}
  if (code.reads.includes('prices')) facts.prices = yield* loadOfferedPrices(reader.organization.id)
  if (code.reads.includes('members')) facts.members = yield* loadMembers(reader, fields, values)
  return facts
})

const loadMembers = Effect.fnUntraced(function* (reader: RecordReader, fields: readonly StoredField[], values: StoredValues) {
  const kind = findRecordKind('$members')
  const linked = fields.flatMap(({ id, reference_target: target }) => {
    const member = values[id]
    return target === 'member' && Predicate.isString(member) ? [{ id, member }] : []
  })
  if (!kind || linked.length === 0) return {}
  const { entries } = yield* loadRecords(reader, kind, { ids: linked.map(({ member }) => member) })
  return Object.fromEntries(
    linked.flatMap(({ id, member }) => {
      const found = entries.find((entry) => entry.id === member)
      return found ? [[id, { id: member, name: found.display_name, values: found.values }]] : []
    }),
  )
})

const failed = ({ label }: StoredAction, reason: string, details: Record<string, string[]> = {}) =>
  apiError(422, 'code_failed', `The code of ${label} did not work, so nothing changed.`, { ...details, code: [reason] })

function readDecision(fields: readonly StoredField[], action: CodeAction, answer: unknown): Decision | ApiError {
  if (!Predicate.isObject(answer) || Array.isArray(answer)) return failed(action, 'It must return { set } or { refuse }.')
  const { set, refuse, ...others } = answer as Record<string, unknown>
  if (Object.keys(others).length > 0 || (set === undefined) === (refuse === undefined)) {
    return failed(action, 'It must return { set } or { refuse }.')
  }
  if (refuse !== undefined) {
    const reason = Predicate.isString(refuse) ? refuse.trim().slice(0, MAX_REFUSAL) : ''
    return reason ? apiError(422, 'action_refused', reason) : failed(action, 'refuse must be a text for staff.')
  }
  if (!Predicate.isObject(set) || Array.isArray(set)) return failed(action, 'set must be an object of field values.')
  const input = set as Record<string, unknown>
  const other = Object.keys(input).find((id) => !action.code.sets.includes(id))
  if (other !== undefined) return failed(action, `It may not set ${other.slice(0, 60)}.`)
  const decided = fields.filter(({ id }) => Object.hasOwn(input, id))
  const { values, errors } = checkValues(decided, input)
  if (Object.keys(errors).length > 0) return failed(action, 'It set a value that does not fit.', errors)
  return { values, emptied: decided.flatMap(({ id }) => (values[id] === undefined ? [id] : [])) }
}

export const decide = Effect.fn('Objects.decide')(function* (
  scope: string,
  { source, fields, action, permissions = [] }: { source: string; fields: readonly StoredField[]; action: CodeAction; permissions?: readonly Permission[] },
  input: { entry: StoredValues; answers: StoredValues; today: string } & Facts,
) {
  const seen = action.code.reads.includes('members') ? readableTargets(permissions) : []
  const answer = yield* (yield* AppCode).run({ scope, reads: [...action.code.reads, ...seen], source, action: action.id, input })
  if (!answer.ok) return yield* failed(action, answer.reason)
  const decision = readDecision(fields, action, answer.value)
  return 'values' in decision ? decision : yield* decision
})

export const requireRealRecords = Effect.fnUntraced(function* (
  organizationId: string,
  fields: readonly StoredField[],
  action: CodeAction,
  { values }: Decision,
) {
  const missing = findMissingReferences(fields, values, yield* loadReferenceNames(organizationId, fields, [{ values }]))
  if (Object.keys(missing).length > 0) return yield* failed(action, 'It chose a record that the business does not have.', missing)
  const chosen = fields.flatMap(({ id, reference_target }) => {
    const price = values[id]
    return reference_target === 'price' && Predicate.isString(price) ? [price] : []
  })
  const offered = yield* loadOfferedPriceIds(organizationId, chosen)
  if (chosen.some((id) => !offered.has(id))) return yield* failed(action, 'It chose a price that the business does not offer.')
})
