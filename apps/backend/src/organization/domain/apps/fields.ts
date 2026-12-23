import type { StoredField, StoredManifest } from '../../db/schema.ts'

export const toStoredFields = (fields: StoredManifest['objects'][number]['fields']): StoredField[] =>
  fields.map((field) => ({ ...field, highlight: false }))

// WHY: The public site never shows who a member is, what they paid, or a price that is not on sale.
export const isSiteField = ({ reference_target: target }: Pick<StoredField, 'reference_target'>) =>
  target === undefined || target === 'program'
