import type { StoredField, StoredManifest } from '../../db/schema.ts'

export const toStoredFields = (fields: StoredManifest['objects'][number]['fields']): StoredField[] =>
  fields.map((field) => ({ ...field, highlight: false }))
