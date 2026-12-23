import type { Schemas } from '@flowfokus/api'

type Field = Schemas['AppField']

export const field = (id: string, label: string, kind: Field['kind'], extra: Partial<Field> = {}): Field => ({
  id,
  label,
  kind,
  required: false,
  options: [],
  ...extra,
})
