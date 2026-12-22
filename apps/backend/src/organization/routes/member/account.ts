import type { Schemas } from '@flowfokus/api'
import { DateTime, Effect, Predicate } from 'effect'
import { Hono } from 'hono'
import { redeemLinkCode } from '../../domain/member-links/index.ts'
import { loadMemberDetail } from '../../domain/serializers/index.ts'
import { getActor, getMember, requireMember } from '../../auth.ts'
import { readJsonObject } from '../../../http/idempotency.ts'
import { type AppContext, effectHandler } from '../../runtime.ts'

export const memberAccountRoutes = new Hono<AppContext>()

memberAccountRoutes.post(
  '/link',
  effectHandler((c) =>
    Effect.gen(function* () {
      const { organization } = c.env.caller
      const user = yield* getActor(c)
      const body = yield* readJsonObject(c)
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const member = yield* redeemLinkCode(organization, user, Predicate.isString(body.code) ? body.code : '', nowIso)
      const { account } = yield* loadMemberDetail(organization.id, member, nowIso)
      return c.json({ data: account }, 201)
    }),
  ),
)

memberAccountRoutes.get(
  '/profile',
  requireMember,
  effectHandler((c) =>
    Effect.gen(function* () {
      const member = yield* getMember(c)
      const data: Schemas['Member'] = {
        id: member.id,
        name: member.name,
        email: member.email,
        created_at: member.createdAt,
      }
      return c.json({ data })
    }),
  ),
)

memberAccountRoutes.get(
  '/account',
  requireMember,
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = c.env.caller.organization
      const member = yield* getMember(c)
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const { account } = yield* loadMemberDetail(organization.id, member, nowIso)
      return c.json({ data: account })
    }),
  ),
)
