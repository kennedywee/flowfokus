import type { Permission } from '@flowfokus/api'
import { Context, Layer } from 'effect'
import type { MemberRow, OrganizationRow, UserRow } from './db/schema.ts'
import type { RateLimitBinding } from './http/rate-limit.ts'
import type { AppRuntime } from './http/runtime.ts'

export type { MemberRow, OrganizationRow, UserRow }

export interface IdentityClaims {
  userWorkosId: string
  organizationWorkosId: string | null
  permissions: Permission[]
  role: string | null
  demo: boolean
}

export interface EnvBindings {
  DB: D1Database
  FLOWFOKUS_ENV?: string
  FLOWFOKUS_DEMO_MODE?: string
  FLOWFOKUS_DEMO_TOKEN?: string
  FLOWFOKUS_TEST_PAYMENTS?: string
  PAYMENTS_ENABLED?: string
  WORKER_SECRET?: string
  PUBLIC_RATE_LIMIT?: RateLimitBinding
  MEMBER_LINK_RATE_LIMIT?: RateLimitBinding
  MEMBER_CHECKOUT_RATE_LIMIT?: RateLimitBinding
  WORKOS_CLIENT_ID?: string
  WORKOS_ISSUER?: string
  WORKOS_JWKS_URL?: string
  WORKOS_API_KEY?: string
  WORKOS_API_BASE_URL?: string
  WORKOS_WEBHOOK_SECRET?: string
  WORKOS_VERIFIED?: string
}

export class ApiEnv extends Context.Service<ApiEnv, EnvBindings>()('flowfokus/api/ApiEnv') {
  static layer(env: EnvBindings): Layer.Layer<ApiEnv> {
    return Layer.succeed(ApiEnv, env)
  }
}

interface AppVariables {
  runtime: AppRuntime
  organization?: OrganizationRow
  user?: UserRow
  member?: MemberRow
  claims?: IdentityClaims
  permissions?: Permission[]
  demo?: boolean
  staffVerified?: boolean
}

export interface AppContext {
  Bindings: EnvBindings
  Variables: AppVariables
}

export function isLocalEnv(env: EnvBindings): boolean {
  const mode = (env.FLOWFOKUS_ENV ?? 'production').trim().toLowerCase()
  return mode === 'development' || mode === 'test'
}

export function isTestPaymentsEnabled(env: EnvBindings): boolean {
  if (!isLocalEnv(env)) return false
  return env.FLOWFOKUS_TEST_PAYMENTS?.trim().toLowerCase() === 'true'
}

export function isOnlinePaymentsEnabled(env: EnvBindings): boolean {
  return env.PAYMENTS_ENABLED?.trim().toLowerCase() === 'true' || isTestPaymentsEnabled(env)
}
