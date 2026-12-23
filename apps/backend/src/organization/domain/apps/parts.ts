import type { Schemas } from '@flowfokus/api'
import { Schema } from 'effect'

export type Problems = Record<string, string[]>
export type Fields = Schemas['AppField'][]

export const text = (max: number) => Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(max))
export const key = Schema.String.check(Schema.isMaxLength(60), Schema.isPattern(/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/))
export const list = <S extends Schema.Top>(item: S, min: number, max: number) =>
  Schema.mutable(Schema.Array(item).check(Schema.isMinLength(min), Schema.isMaxLength(max)))

export const AppFilter = Schema.Struct({ field: key, value: Schema.Union([Schema.String, Schema.Boolean]) })

export function add(problems: Problems, path: string, message: string): void {
  problems[path] = [...(problems[path] ?? []), message]
}

export function findRepeats(values: readonly string[]): number[] {
  return values.flatMap((value, index) => (values.indexOf(value) < index ? [index] : []))
}

export function checkFilter(fields: Fields, filter: Schemas['AppFilter'], path: string, problems: Problems): void {
  const field = fields.find(({ id }) => id === filter.field)
  if (field?.kind !== 'choice' && field?.kind !== 'checkbox') {
    return add(problems, `${path}.field`, 'is not a choice or checkbox field of the object')
  }
  const fits =
    field.kind === 'checkbox'
      ? typeof filter.value === 'boolean'
      : typeof filter.value === 'string' && field.options.includes(filter.value)
  if (!fits) add(problems, `${path}.value`, 'does not fit the field')
}
