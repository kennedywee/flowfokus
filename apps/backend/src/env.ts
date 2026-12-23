import { Context, Layer } from 'effect'
import type { OrganizationNamespace } from './organization/caller.ts'
import type { CodeLoader } from './sandbox/run.ts'

export interface RateLimitBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>
}

export interface EnvBindings {
  DB: D1Database
  ORGANIZATIONS: OrganizationNamespace
  APP_CODE?: CodeLoader
  FLOWFOKUS_ENV?: string
  FLOWFOKUS_DEMO_MODE?: string
  FLOWFOKUS_DEMO_TOKEN?: string
  FLOWFOKUS_TEST_PAYMENTS?: string
  PAYMENTS_ENABLED?: string
  WORKER_SECRET?: string
  WORKER_SECRET_PREVIOUS?: string
  OPERATIONS_SECRET?: string
  PUBLIC_RATE_LIMIT?: RateLimitBinding
  MEMBER_JOIN_RATE_LIMIT?: RateLimitBinding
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
