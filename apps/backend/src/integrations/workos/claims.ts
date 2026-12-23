import type { Permission } from '@flowfokus/api'

export interface IdentityClaims {
  userWorkosId: string
  organizationWorkosId: string | null
  permissions: Permission[]
  role: string | null
  demo: boolean
}
