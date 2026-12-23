import type { Permission } from '@flowfokus/api'
import { and, eq } from 'drizzle-orm'
import { Effect, Predicate } from 'effect'
import { isFeatureInEffect } from '../../../directory/features.ts'
import { type ApiError, apiError } from '../../../http/errors.ts'
import { AppCode } from '../../../sandbox/service.ts'
import { Database } from '../../db/client.ts'
import { appVersions, type StoredAction, type StoredField, type StoredValues } from '../../db/schema.ts'
import { checkValues } from '../forms/values.ts'
import { loadOfferedPrices, loadOfferedPriceIds } from './prices.ts'
import { findMissingReferences, loadReferenceNames } from './references.ts'

const MAX_REFUSAL = 200

export type CodeAction = StoredAction & Required<Pick<StoredAction, 'code'>>
export interface Decision {
  values: StoredValues
  emptied: string[]
}

export const usesCode = (action: StoredAction): action is CodeAction => action.code !== undefined

export const requireCodeFeature = Effect.fnUntraced(function* (organizationId: string) {
  if (yield* isFeatureInEffect(organizationId, 'app_code')) return
  return yield* apiError(503, 'code_unavailable', 'App code is turned off for this gym.')
})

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
  organizationId: string,
  { code }: CodeAction,
  permissions: readonly Permission[],
) {
  if (!code.reads.includes('prices')) return {}
  if (!permissions.includes('products:read')) {
    return yield* apiError(403, 'forbidden', 'This action needs the products:read permission.')
  }
  return { prices: yield* loadOfferedPrices(organizationId) }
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
  organizationId: string,
  { source, fields, action }: { source: string; fields: readonly StoredField[]; action: CodeAction },
  input: { entry: StoredValues; answers: StoredValues; today: string; prices?: unknown },
) {
  const answer = yield* (yield* AppCode).run({ scope: organizationId, reads: action.code.reads, source, action: action.id, input })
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
  if (Object.keys(missing).length > 0) return yield* failed(action, 'It chose a record that the gym does not have.', missing)
  const chosen = fields.flatMap(({ id, reference_target }) => {
    const price = values[id]
    return reference_target === 'price' && Predicate.isString(price) ? [price] : []
  })
  const offered = yield* loadOfferedPriceIds(organizationId, chosen)
  if (chosen.some((id) => !offered.has(id))) return yield* failed(action, 'It chose a price that the gym does not offer.')
})
