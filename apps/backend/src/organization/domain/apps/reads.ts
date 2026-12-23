import type { Schemas } from '@flowfokus/api'
import { Schema } from 'effect'
import { findRecordKind, RECORD_TYPES } from '../records/fields.ts'
import { add, findRepeats, key, list, type Problems } from './parts.ts'

const codeName = Schema.String.check(Schema.isMaxLength(40), Schema.isPattern(/^[a-zA-Z][a-zA-Z0-9_]*$/))

export const AppReads = list(
  Schema.Struct({ as: codeName, object_type: Schema.Union([key, Schema.Literals(RECORD_TYPES)]) }),
  0,
  5,
)

export function checkReads(
  objects: readonly Pick<Schemas['AppObject'], 'type'>[],
  reads: readonly Schemas['AppRead'][],
  path: string,
  problems: Problems,
): void {
  for (const [index, { object_type: type }] of reads.entries()) {
    if (!findRecordKind(type) && !objects.some((object) => object.type === type)) {
      add(problems, `${path}.${index}.object_type`, 'is not an object of this app')
    }
  }
  for (const index of findRepeats(reads.map(({ as }) => as))) add(problems, `${path}.${index}.as`, 'is used twice')
}
