import { type Permission, RECORD_KINDS, type RecordKind } from '@flowfokus/api'

export { findRecordKind, PROGRAM_KIND_NAME, RECORD_KINDS, type RecordKind, type RecordName } from '@flowfokus/api'

export const RECORD_TYPES = RECORD_KINDS.map(({ type }) => type)

export const mayRead = ({ needs }: RecordKind, permissions: readonly Permission[]) =>
  needs.every((permission) => permissions.includes(permission))
