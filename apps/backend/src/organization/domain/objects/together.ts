import { Effect, Exit, Schema } from 'effect'
import { ApiError, apiError } from '../../../http/errors.ts'
import { type DatabaseError, transact } from '../../db/client.ts'
import type { StoredValues } from '../../db/schema.ts'
import { runPlainAction, type RunOptions } from './actions.ts'
import { createEntry, updateEntry } from './entries.ts'
import { requireEntry } from './rows.ts'

const MAX_CHANGES = 50

const Values = Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown))
const Change = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('add'), object_id: Schema.String, values: Values }),
  Schema.Struct({
    kind: Schema.Literal('change'),
    object_id: Schema.String,
    entry_id: Schema.String,
    values: Values,
    clear: Schema.optionalKey(Schema.Array(Schema.String)),
    updated_at: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({ kind: Schema.Literal('run'), object_id: Schema.String, entry_id: Schema.String, action_id: Schema.String, values: Values }),
])
const decode = Schema.decodeUnknownExit(
  Schema.Struct({ changes: Schema.Array(Change).check(Schema.isMinLength(1), Schema.isMaxLength(MAX_CHANGES)) }),
  { onExcessProperty: 'error' },
)

const change = Effect.fnUntraced(function* (
  organizationId: string,
  { object_id: objectId, entry_id: entryId, values = {}, clear = [], updated_at }: Extract<typeof Change.Type, { kind: 'change' }>,
  options: RunOptions,
) {
  const { definition, row } = yield* requireEntry(organizationId, objectId, entryId)
  // WHY: An earlier change of the same request can have changed this entry, so only the named fields are replaced.
  const known = Object.fromEntries(definition.fields.flatMap(({ id }) => (row.values[id] === undefined ? [] : [[id, row.values[id]]])))
  const next: StoredValues = { ...known, ...(values as StoredValues) }
  for (const id of clear) delete next[id]
  return yield* updateEntry(organizationId, objectId, entryId, { values: next, updated_at }, options)
})

function make(organizationId: string, step: typeof Change.Type, options: RunOptions) {
  if (step.kind === 'add') return createEntry(organizationId, step.object_id, { values: step.values }, options)
  if (step.kind === 'change') return change(organizationId, step, options)
  return runPlainAction(organizationId, { id: step.object_id, entryId: step.entry_id, actionId: step.action_id }, { values: step.values }, options)
}

const nameStep = (index: number, count: number) => (error: ApiError | DatabaseError) =>
  error._tag === 'ApiError' && count > 1
    ? Effect.fail(new ApiError({ status: error.status, code: error.code, details: error.details, message: `Change ${index + 1} of ${count}: ${error.message}` }))
    : Effect.fail(error)

export const changeEntries = Effect.fn('Objects.changeEntries')(function* (organizationId: string, body: Record<string, unknown>, options: RunOptions) {
  const read = decode(body)
  if (Exit.isFailure(read)) {
    return yield* apiError(422, 'validation_failed', 'The changes are invalid.', { changes: [`must be 1 to ${MAX_CHANGES} of add, change, or run`] })
  }
  const { changes } = read.value
  return yield* Effect.forEach(changes, (step, index) => make(organizationId, step, options).pipe(Effect.catch(nameStep(index, changes.length))))
}, transact)
