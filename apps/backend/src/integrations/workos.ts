import { Context, Effect, Layer } from 'effect'
import { ApiEnv } from '../env.ts'
import type { ApiError } from '../http/errors.ts'
import type { IdentityClaims } from './workos/claims.ts'
import {
  makeWorkosClient,
  type WorkosInvitation,
  type WorkosOrganizationMembership,
  type WorkosOrganizationRecord,
  type WorkosRole,
  type WorkosUserRecord,
} from './workos/client.ts'
import { makeVerifyJwt } from './workos/jwt.ts'
import { constantTimeEqual, makeWebhookVerifier, signWorkosWebhook } from './workos/webhook.ts'

export { constantTimeEqual, signWorkosWebhook }
export type { WorkosOrganizationMembership, WorkosRole, WorkosUserRecord }

export class Workos extends Context.Service<
  Workos,
  {
    verifyJwt(token: string): Effect.Effect<IdentityClaims, ApiError>
    readonly requireWebhookSecret: Effect.Effect<string, ApiError>
    verifyWebhookSignature(body: string, header: string | undefined, secret: string): Effect.Effect<void, ApiError>
    getUser(id: string): Effect.Effect<WorkosUserRecord, ApiError>
    getOrganization(id: string): Effect.Effect<WorkosOrganizationRecord, ApiError>
    listOrganizationUsers(organizationWorkosId: string): Effect.Effect<WorkosUserRecord[], ApiError>
    listRoles(organizationWorkosId: string): Effect.Effect<WorkosRole[], ApiError>
    listInvitations(organizationWorkosId: string): Effect.Effect<WorkosInvitation[], ApiError>
    listOrganizationMemberships(organizationWorkosId: string): Effect.Effect<WorkosOrganizationMembership[], ApiError>
    createInvitation(input: {
      email: string
      organizationId: string
      roleSlug: string
      inviterUserId?: string
    }): Effect.Effect<Record<string, unknown>, ApiError>
    revokeInvitation(id: string): Effect.Effect<void, ApiError>
    updateMembershipRole(workosMembershipId: string, roleSlug: string): Effect.Effect<Record<string, unknown>, ApiError>
    deleteMembership(workosMembershipId: string): Effect.Effect<void, ApiError>
  }
>()('flowfokus/api/Workos') {
  static readonly layer: Layer.Layer<Workos, never, ApiEnv> = Layer.effect(
    Workos,
    Effect.gen(function* () {
      const env = yield* ApiEnv
      return Workos.of({
        verifyJwt: makeVerifyJwt(env),
        ...makeWebhookVerifier(env),
        ...makeWorkosClient(env),
      })
    }),
  )
}
