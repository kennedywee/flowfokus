import type { Permission } from '@flowfokus/api'
import type { OrganizationRow, UserRow } from '../directory/schema.ts'
import type { SchemaStatus } from './db/migrator.ts'

interface PublicCaller {
  area: 'public'
  organization: OrganizationRow
}

interface MemberCaller {
  area: 'member'
  organization: OrganizationRow
  user: UserRow
  verifiedEmail?: string
}

export interface StaffCaller {
  area: 'staff'
  organization: OrganizationRow
  user: UserRow
  permissions: Permission[]
  demo: boolean
}

export type Caller = PublicCaller | MemberCaller | StaffCaller

export interface OrganizationStub {
  handle(request: Request, caller: Caller): Promise<Response>
  status(): Promise<SchemaStatus>
}

export interface OrganizationNamespace {
  getByName(organizationId: string): OrganizationStub
}
