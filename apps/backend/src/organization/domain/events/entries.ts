import { Effect } from 'effect'
import type { MetaobjectDefinitionRow } from '../../db/schema.ts'
import { recordEvents, type Save } from './record.ts'

type Change = { type: 'entry.created' | 'entry.archived' } | { type: 'entry.updated'; changedFields: readonly string[] }

export const recordEntryEvent = Effect.fn('Events.recordEntryEvent')(function* (
  { id, organizationId, type, appId }: Pick<MetaobjectDefinitionRow, 'id' | 'organizationId' | 'type' | 'appId'>,
  entryId: string,
  change: Change,
  save: Save,
) {
  const object = { metaobject_id: id, metaobject_type: type, ...(appId ? { app_id: appId } : {}) }
  if (change.type !== 'entry.updated') {
    return yield* recordEvents(organizationId, [{ type: change.type, subjectId: entryId, payload: object }], save)
  }
  const payload = { ...object, changed_fields: change.changedFields }
  yield* recordEvents(organizationId, [{ type: change.type, subjectId: entryId, payload }], save)
})
